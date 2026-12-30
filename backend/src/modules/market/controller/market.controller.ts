/** Layer HTTP: danh sách, thẻ và món cùng model trên chợ. */
import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { forYouQuerySchema, itemRefSchema, marketQuerySchema } from '@homecare/shared';
import { Authenticated, CurrentUser, type AuthenticatedUser } from '../../identity';
import { ForYouService } from '../service/for-you.service';
import { MarketInterestService } from '../service/market-interest.service';
import { MarketService } from '../service/market-item.service';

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
  ) {}

  /** Món xếp riêng cho người đang đăng nhập, kèm lý do. */
  @Get('for-you')
  forYou(@CurrentUser() user: AuthenticatedUser, @Query() query: ForYouQueryDto) {
    return this.suggestions.page(user, query);
  }

  /** App gọi khi mở trang món; món không còn thì bỏ qua, không báo lỗi. */
  @Post('items/:kind/:id/views')
  @HttpCode(204)
  view(@CurrentUser() user: AuthenticatedUser, @Param() ref: ItemRefDto) {
    return this.interest.record(user.id, 'VIEW', [ref]);
  }

  @Get('items')
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: MarketQueryDto) {
    return this.market.list(query, user.id);
  }

  @Get('items/:kind/:id')
  async card(@CurrentUser() user: AuthenticatedUser, @Param() ref: ItemRefDto) {
    const [card] = await this.market.cards([ref], user.id);
    return card;
  }

  @Get('alternatives/:kind/:id')
  alternatives(@CurrentUser() user: AuthenticatedUser, @Param() ref: ItemRefDto) {
    return this.market.alternatives(ref, user.id);
  }
}
