# Spec: API KPI vận hành cho admin (HC-129)

- Vùng code: `backend/src/modules/kpi`, `backend/src/modules/booking`, `backend/src/modules/support`, `packages/shared/src/kpi.ts`, `backend/test/admin-kpi.e2e-spec.ts`
- Trạng thái: Đã triển khai

## 1. API

Tất cả route dưới `@Roles('ADMIN')` (khách/KTV/anonymous nhận 403/401). Query zod `.strict()` dùng chung `from`, `to` dạng ISO datetime có độ lệch múi giờ; `from < to`, tối đa 366 ngày; field lạ hoặc khoảng sai nhận 400.

### `GET /api/v1/admin/kpi?from=...&to=...`

Trả `AdminKpiResponse`:

- `totals`:
  - `totalBookings` — số đơn tạo trong `[from, to)`.
  - `cancelledBookings`, `cancelRate` = hủy / tổng đơn (0..1, null nếu tổng = 0).
  - `acceptedBookings`, `averageAcceptSeconds` — thời gian từ lúc tạo đơn đến lần `ASSIGNED` đầu tiên trong lịch sử trạng thái, trung bình (giây, làm tròn).
  - `arrivedBookings`, `onTimeBookings`, `onTimeRate` = đúng giờ / số đơn có mốc `ARRIVED`; đúng giờ khi đến nơi không muộn quá **10 phút** so với `scheduledStart`.
  - `disputedBookings`, `complaintRate` = số đơn có ít nhất một khiếu nại (mọi trạng thái) / tổng đơn.
  - `redoBookings`, `redoRate` = số đơn làm lại (`parentBookingId != null`) / tổng đơn.
  - `ratingCount`, `averageRating` — trung bình số sao của các đánh giá gắn với đơn tạo trong khoảng (làm tròn 2 chữ số).
- `daily[]`: theo từng ngày Việt Nam (UTC+7) trong khoảng: `date`, `totalBookings`, `cancelledBookings`, `completedBookings`, `arrivedBookings`, `onTimeBookings`, `averageRating`.

### `GET /api/v1/admin/kpi/bookings?from=...&to=...&metric=...`

`metric` ∈ `total | cancelled | accept | on-time | complaint | redo | rating`. Trả `{ metric, from, to, total, items[] }`, mỗi item là đơn gốc: `id`, `code`, `customerName`, `serviceTitle`, `status`, `scheduledStart`, `createdAt`, `note` (ví dụ "Nhận ca sau 120 giây", "Trễ 25 phút", "3 sao"). Danh sách mới nhất trước; dùng cho HC-131 khi bấm vào thẻ KPI.

## 2. Ranh giới module & dữ liệu

- `KpiModule` chỉ import `BookingModule`, `SupportModule`; không query trực tiếp bảng của module khác.
- Booking cung cấp `BookingQueryService.getAdminKpiBookingFacts(from, to)` (đọc booking + lịch sử trạng thái + đánh giá; tra tên dịch vụ/khách qua `CatalogService`/`UserDirectoryService`).
- Support cung cấp `DisputeMetricsService.getDisputedBookingIds(ids)` (export qua `support/index.ts`).
- Tính toán là hàm thuần `domain/kpi.calculator.ts`; chỉ đọc nên không có audit/outbox/migration.

## 3. Kiểm thử

- Unit: `backend/src/modules/kpi/domain/kpi.calculator.spec.ts` — số liệu khớp dữ liệu biết trước, ân hạn đúng giờ 10 phút, khoảng rỗng, lọc danh sách đơn gốc.
- E2E: `backend/test/admin-kpi.e2e-spec.ts` — AC1: 4 đơn dựng sẵn với kết quả tính tay (tổng 4, hủy 1 → 0.25, nhận ca TB 140 giây, đúng giờ 2/3 → 0.6667, khiếu nại 1 → 0.25, làm lại 1 → 0.25, điểm TB 4.0, daily 4 ngày) khớp tuyệt đối; AC2: 401/403 cho customer/technician và chỉ ADMIN gọi được; 400 query sai; danh sách đơn gốc đúng theo từng metric.
