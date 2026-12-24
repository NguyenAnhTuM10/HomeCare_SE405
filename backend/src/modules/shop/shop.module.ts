/** Layer module gian hàng đồ mới: nối HTTP và cổng tồn kho. */
import { Module } from '@nestjs/common';
import { StorageModule } from '../../infra/storage';
import { UserDirectoryModule } from '../identity';
import { PeopleModule } from '../people';
import { ProfileModule } from '../profile';
import {
  AdminShopController,
  ShopController,
  ShopProductController,
} from './controller/shop.controller';
import { ShopCatalogService } from './service/shop-catalog.service';
import { ShopPhotoService } from './service/shop-photo.service';
import { ShopProductService } from './service/shop-product.service';
import { PrismaShopStockService, ShopStockService } from './service/shop-stock.service';
import { ShopService } from './service/shop.service';
import { ShopStatsService } from './service/shop-stats.service';

/** Phần không có controller: danh mục, tồn kho và số liệu bán, dùng chung cho API và worker. */
@Module({
  providers: [
    ShopCatalogService,
    ShopStatsService,
    { provide: ShopStockService, useClass: PrismaShopStockService },
  ],
  exports: [ShopStockService, ShopCatalogService, ShopStatsService],
})
export class ShopCoreModule {}

@Module({
  imports: [ShopCoreModule, StorageModule, UserDirectoryModule, ProfileModule, PeopleModule],
  controllers: [ShopController, ShopProductController, AdminShopController],
  providers: [ShopService, ShopProductService, ShopPhotoService],
})
export class ShopModule {}
