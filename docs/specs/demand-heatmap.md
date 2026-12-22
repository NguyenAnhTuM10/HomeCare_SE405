# Spec: Admin — bản đồ nhiệt nhu cầu theo khu vực và khung giờ (HC-79)

- Vùng code: `backend/src/modules/recommendation` (controller/domain/service), `backend/src/modules/booking` (truy vấn lịch hoàn tất), `packages/shared/src/recommendation.ts`, `frontend/src/pages/admin/AdminDemandHeatmapPage.tsx`, `frontend/src/layouts/AdminLayout.tsx`, `frontend/src/App.tsx`
- Trạng thái: Đã triển khai

## 1. Mục tiêu

Admin xem nhu cầu thực tế theo **khu vực** (quận/huyện TP.HCM) và **khung giờ** (0–23 giờ Việt Nam) từ các lịch **đã hoàn tất** (`COMPLETED`) trong khoảng ngày chọn trước, để điều phối nhân sự và theo dõi xu hướng.

## 2. API

`GET /api/v1/admin/demand-heatmap` — yêu cầu Bearer token, `@Roles('ADMIN')`.

Query (zod `.strict()` trong `packages/shared/src/recommendation.ts`):

| Trường      | Kiểu            | Ràng buộc            |
| ----------- | --------------- | -------------------- |
| `days`      | int (coerce)    | 7..180, mặc định 60  |
| `serviceId` | uuid (tuỳ chọn) | lọc theo một dịch vụ |

Phản hồi `DemandHeatmapResponse`:

- `generatedAt`, `days`, `totalCompleted`, `maxCellCount`.
- `byHour`: mảng 24 số đếm theo giờ 0..23 (giờ Việt Nam, UTC+7) toàn bộ khu vực.
- `areas[]`: `{ district, total, byHour }` — gom theo quận/huyện gần tâm nhất (`nearestDistrict` trong `domain/hcmc.ts`), sắp xếp tổng giảm dần.
- `cells[]`: `{ gridKey, lat, lng, district, count }` — ô lưới làm tròn 2 chữ số thập phân (~1,1 km), sắp xếp số lượt giảm dần. Không trả toạ độ thô của khách.

## 3. Logic & bảo mật

- Module recommendation gọi `BookingQueryService.getCompletedDemandRows(days, serviceId)` qua `index.ts` của booking (không đọc bảng booking trực tiếp — quy tắc 1). Truy vấn chỉ lấy booking `COMPLETED` có `scheduledStart >= now - days`.
- Gộp bằng hàm thuần `buildDemandHeatmap` (unit test riêng); thao tác chỉ đọc nên không có state/history/audit/outbox.
- Chặn ẩn danh 401, vai trò không phải ADMIN 403, query sai/field lạ 400 (`AppException` qua ZodValidationPipe toàn cục). Không có dữ liệu của người dùng cụ thể nên không có nguy cơ IDOR; toạ độ được làm tròn lưới trước khi trả.

## 4. Giao diện web admin

- Trang `/admin/demand-heatmap`, mục nav **Bản đồ nhiệt** trong `AdminLayout` (cùng ngôn ngữ giao diện admin hiện có: slate/sky, lucide 1.71.0, Tailwind 3.4.19).
- Hiển thị 3 thẻ tổng quan, bảng nhiệt khu vực × 8 khung 3 giờ (màu đậm theo số lịch), dòng tổng theo khung giờ, danh sách ô lưới nóng nhất; lọc 7/30/60/180 ngày, nút Làm mới; trạng thái đang tải/lỗi/rỗng bằng tiếng Việt.

## 5. Kiểm thử

- Unit: `backend/src/modules/recommendation/domain/demand-heatmap.spec.ts` — quy đổi giờ VN, gom quận/ô lưới, rỗng.
- E2E: `backend/test/demand-heatmap.e2e-spec.ts` — 401/403, 400 query sai, admin nhận số liệu đúng theo khu vực/giờ, bỏ qua lịch hủy/cũ, lọc theo `serviceId`.
