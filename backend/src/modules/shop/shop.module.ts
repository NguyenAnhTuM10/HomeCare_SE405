/** Layer module gian hàng đồ mới: nối HTTP và cổng tồn kho. */
import { Module } from '@nestjs/common';
import { StorageModule } from '../../infra/storage';
import { UserDirectoryModule } from '../identity';
import { PeopleModule } from '../people';
import { ProfileModule } from '../profile';
import { AdminShopController, ShopController, ShopProductController } from './shop.controller';
import { ShopCatalogService } from './shop-catalog.service';
import { ShopPhotoService } from './shop-photo.service';
import { ShopProductService } from './shop-product.service';
import { PrismaShopStockService, ShopStockService } from './shop-stock.service';
import { ShopService } from './shop.service';
import { ShopStatsService } from './shop-stats.service';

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
