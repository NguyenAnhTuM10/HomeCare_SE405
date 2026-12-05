/**
 * Public API of the catalog module. Other modules (e.g. booking HC-33) import ONLY from here:
 *   import { CatalogService } from '../catalog';
 *
 * Vì sao: luật "module khác chỉ import qua index.ts" (CLAUDE.md, quy tắc 1; ESLint kiểm tra).
 * Export CatalogService để booking (HC-33) gọi `quote()` (công thức T = G + F - D, HC-29) và lấy phí F/bảo hành
 * mà không đọc bảng catalog.
 * [QUAN TRỌNG] Đây là cổng duy nhất để dùng lại công thức báo giá: một công thức cho mọi kênh.
 */
export { CatalogModule } from './catalog.module';
export { CatalogService } from './service/catalog.service';
export type { PricingSettings } from './mapper/catalog.mapper';
