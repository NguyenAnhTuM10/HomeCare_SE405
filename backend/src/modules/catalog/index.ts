/**
 * API công khai của catalog (HC-29, HC-33), module khác chỉ import qua đây theo CLAUDE.md quy tắc 1.
 * Booking dùng CatalogService để báo giá, giữ lượt voucher và đọc tóm tắt dịch vụ cho danh sách, chi tiết.
 * [QUAN TRỌNG] Mọi kênh dùng chung công thức báo giá và catalog giữ quyền truy vấn dữ liệu của mình.
 * HC-57: payments đọc hoa hồng. HC-121: booking chọn và đọc phiên bản checklist qua CatalogService.
 */
// [GoF: Facade] CatalogService tập hợp truy vấn và nghiệp vụ catalog sau mặt tiền này để các module khác dùng chung.
export { CatalogModule } from './catalog.module';
export { CatalogService } from './service/catalog.service';
export type { PricingSettings } from './mapper/catalog.mapper';
export { dispatchDomain } from './repository/dispatch-domain';
