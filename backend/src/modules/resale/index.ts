/**
 * Cổng công khai resale (spec §9): root module nạp API hoặc listener theo vai trò.
 * Module khác chỉ dùng service kiểm định qua cổng này.
 */
export { ResaleModule, ResaleSaleModule, ResaleWorkerModule } from './resale.module';
export { ResaleInspectionService } from './service/resale-inspection.service';
export { ResaleSaleService } from './service/resale-sale.service';
export { ResaleCatalogService } from './service/resale-catalog.service';
