/** Cổng công khai module shop: module khác chỉ import từ đây. */
export { ShopCoreModule, ShopModule } from './shop.module';
export { ShopStockService, type SaleLine } from './shop-stock.service';
export { ShopCatalogService } from './shop-catalog.service';
export { ShopStatsService } from './shop-stats.service';
