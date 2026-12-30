/** Layer module chợ: ghép nguồn shop và resale qua cổng công khai. */
import { Module } from '@nestjs/common';
import { PeopleModule } from '../people';
import { ProfileModule } from '../profile';
import { ResaleSaleModule } from '../resale';
import { ShopCoreModule } from '../shop';
import { MarketController } from './controller/market.controller';
import { MarketSignalRepository } from './repository/market-signal.repository';
import { ForYouService } from './service/for-you.service';
import { RelatedItemsService } from './service/related-items.service';
import { MarketInterestService } from './service/market-interest.service';
import { MarketItemService, MarketService } from './service/market-item.service';

/** Phần không có controller: thẻ món đồ cho cộng đồng, trưng bày và đơn hàng, ở cả API lẫn worker. */
@Module({
  imports: [ShopCoreModule, ResaleSaleModule, PeopleModule],
  providers: [
    MarketService,
    { provide: MarketItemService, useExisting: MarketService },
    MarketInterestService,
    MarketSignalRepository,
  ],
  exports: [MarketItemService, MarketService, MarketInterestService, MarketSignalRepository],
})
export class MarketItemModule {}

@Module({
  imports: [MarketItemModule, PeopleModule, ProfileModule],
  controllers: [MarketController],
  providers: [ForYouService, RelatedItemsService],
})
export class MarketModule {}
