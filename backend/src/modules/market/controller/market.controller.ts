/** Layer HTTP: danh sách, thẻ và món cùng model trên chợ. */
import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import {
  forYouQuerySchema,
  itemRefSchema,
  marketQuerySchema,
  type MarketItemCard,
} from '@homecare/shared';
import { Authenticated, CurrentUser, type AuthenticatedUser } from '../../identity';
import { ForYouService } from '../service/for-you.service';
import { MarketInterestService } from '../service/market-interest.service';
import { MarketService } from '../service/market-item.service';
import { RelatedItemsService } from '../service/related-items.service';

class MarketQueryDto extends createZodDto(marketQuerySchema) {}
class ForYouQueryDto extends createZodDto(forYouQuerySchema) {}
class ItemRefDto extends createZodDto(itemRefSchema) {}

@Controller('market')
@Authenticated()
export class MarketController {
  constructor(
    private readonly market: MarketService,
    private readonly suggestions: ForYouService,
    private readonly interest: MarketInterestService,
    private readonly relatedItems: RelatedItemsService,
  ) {}

  /** Món xếp riêng cho người đang đăng nhập, kèm lý do. */
  @Get('for-you')
  async forYou(@CurrentUser() user: AuthenticatedUser, @Query() query: ForYouQueryDto) {
    const page = await this.suggestions.page(user, query);
    if (query.category && !query.cursor) await this.searched(user, page.items);
    return page;
  }

  /** App gọi khi mở trang món; món không còn thì bỏ qua, không báo lỗi. */
  @Post('items/:kind/:id/views')
  @HttpCode(204)
  view(@CurrentUser() user: AuthenticatedUser, @Param() ref: ItemRefDto) {
    return this.interest.record(user.id, 'VIEW', [ref]);
  }

  /** "Không quan tâm": món này thôi hiện trong gợi ý và loại hàng đó bớt điểm. */
  @Post('items/:kind/:id/dismiss')
  @HttpCode(204)
  dismiss(@CurrentUser() user: AuthenticatedUser, @Param() ref: ItemRefDto) {
    return this.interest.record(user.id, 'HIDE', [ref]);
  }

  @Get('items')
  async list(@CurrentUser() user: AuthenticatedUser, @Query() query: MarketQueryDto) {
    const page = await this.market.list(query, user.id);
    const browsing = !query.cursor && !query.seller && !query.affiliateOnly;
    if (browsing && (query.category || (query.q?.length ?? 0) >= 3))
      await this.searched(
        user,
        page.items.map((card) => ({ card })),
      );
    return page;
  }

  /** Tìm chữ hoặc mở một nhóm hàng cũng là quan tâm, dù nhẹ: ghi vào ba món đầu của kết quả. */
  private searched(user: AuthenticatedUser, items: { card: MarketItemCard }[]) {
    const refs = items.slice(0, 3).map(({ card }) => card.ref);
    return this.interest.record(user.id, 'SEARCH', refs);
  }

  @Get('items/:kind/:id')
  async card(@CurrentUser() user: AuthenticatedUser, @Param() ref: ItemRefDto) {
    const [card] = await this.market.cards([ref], user.id);
    return card;
  }

  /** "Xem món khác" ở trang bài và giỏ hàng. */
  @Get('items/:kind/:id/related')
  related(@CurrentUser() user: AuthenticatedUser, @Param() ref: ItemRefDto) {
    return this.relatedItems.of(ref, user.id);
  }

  @Get('alternatives/:kind/:id')
  alternatives(@CurrentUser() user: AuthenticatedUser, @Param() ref: ItemRefDto) {
    return this.market.alternatives(ref, user.id);
  }
}
