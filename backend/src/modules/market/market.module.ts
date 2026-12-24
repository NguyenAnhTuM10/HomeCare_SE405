/** Layer module chợ: ghép nguồn shop và resale qua cổng công khai. */
import { Module } from '@nestjs/common';
import { PeopleModule } from '../people';
import { ResaleSaleModule } from '../resale';
import { ShopCoreModule } from '../shop';
import { MarketController } from './controller/market.controller';
import { MarketItemService, MarketService } from './service/market-item.service';

/** Phần không có controller: thẻ món đồ cho cộng đồng, trưng bày và đơn hàng, ở cả API lẫn worker. */
@Module({
  imports: [ShopCoreModule, ResaleSaleModule, PeopleModule],
  providers: [MarketService, { provide: MarketItemService, useExisting: MarketService }],
  exports: [MarketItemService, MarketService],
})
export class MarketItemModule {}

@Module({ imports: [MarketItemModule], controllers: [MarketController] })
export class MarketModule {}
