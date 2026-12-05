/**
 * Public API of the catalog module. Other modules (e.g. the quote formula, HC-29) import ONLY from here:
 *   import { CatalogService } from '../catalog';
 *
 * Vì sao: luật "module khác chỉ import qua index.ts" (CLAUDE.md, quy tắc 1; ESLint kiểm tra).
 * Export CatalogService để HC-29 (công thức báo giá T = G + F - D) lấy phí F và cấu hình bảo hành mà không đọc bảng catalog.
 */
export { CatalogModule } from './catalog.module';
export { CatalogService } from './service/catalog.service';
export type { PricingSettings } from './mapper/catalog.mapper';
