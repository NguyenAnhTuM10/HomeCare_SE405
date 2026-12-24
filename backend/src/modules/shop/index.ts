/** Cổng công khai module shop: module khác chỉ import từ đây. */
export { ShopCoreModule, ShopModule } from './shop.module';
export { ShopStockService, type SaleLine } from './service/shop-stock.service';
export { ShopCatalogService, type ShopContact } from './service/shop-catalog.service';
export { ShopStatsService } from './service/shop-stats.service';
