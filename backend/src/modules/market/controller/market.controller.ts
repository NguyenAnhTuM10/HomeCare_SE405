/** Layer HTTP: danh sách, thẻ và món cùng model trên chợ. */
import { Controller, Get, Param, Query } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { itemRefSchema, marketQuerySchema } from '@homecare/shared';
import { Authenticated, CurrentUser, type AuthenticatedUser } from '../../identity';
import { MarketService } from '../service/market-item.service';

class MarketQueryDto extends createZodDto(marketQuerySchema) {}
class ItemRefDto extends createZodDto(itemRefSchema) {}

@Controller('market')
@Authenticated()
export class MarketController {
  constructor(private readonly market: MarketService) {}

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
