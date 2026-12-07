/**
 * Public API of the catalog module. Other modules (e.g. booking HC-33) import ONLY from here:
 *   import { CatalogService } from '../catalog';
 *
 * Vì sao: luật "module khác chỉ import qua index.ts" (CLAUDE.md, quy tắc 1; ESLint kiểm tra).
 * Booking (HC-33) gọi `quote()`, `getServiceSummary()` và `reserveVoucher()` tại đây để dùng công thức HC-29
 * và giữ lượt theo BKG-2 qua module sở hữu dữ liệu.
 * [QUAN TRỌNG] Đây là cổng duy nhất để dùng lại công thức báo giá: một công thức cho mọi kênh.
 */
// [GoF: Facade] CatalogService tập hợp truy vấn và nghiệp vụ catalog sau mặt tiền này để các module khác dùng chung.
export { CatalogModule } from './catalog.module';
export { CatalogService } from './service/catalog.service';
export type { PricingSettings } from './mapper/catalog.mapper';
