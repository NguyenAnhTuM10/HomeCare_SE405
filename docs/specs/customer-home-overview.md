# Spec: Trang chủ app khách + API tổng quan (HC-98)

- Vùng code: `mobile/src/features/customer/home/index.tsx`, `backend/src/modules/profile` (`home-overview.*`, `controller/home-overview.controller.ts`, `service/home-overview.service.ts`, `domain/home-alerts.ts`), `backend/src/modules/booking`, `backend/src/modules/payments`, `packages/shared/src/overview.ts`
- Trạng thái: Đã triển khai

## 1. Mục tiêu

Thay màn Tổng quan của prototype trên app khách bằng dữ liệu thật: số thiết bị, cảnh báo, lịch sắp tới, thanh toán gần đây và lối tắt. Mục **Gợi ý cho bạn** vẫn gọi thẳng `GET /recommendations` (HC-43) độc lập, nên trang chủ không chờ HC-43 và API tổng quan chỉ gom dữ liệu tài khoản (gói C + đọc công khai booking/payments).

## 2. API

`GET /api/v1/home/overview` — Bearer token, `@Roles('CUSTOMER')`, chỉ dữ liệu của chính người gọi (`@CurrentUser().id`, mọi truy vấn lọc theo chủ sở hữu — chống IDOR).

Phản hồi `CustomerHomeOverview` (hợp đồng trong `packages/shared/src/overview.ts`):

- `stats`: `devices`, `devicesNeedingAttention` (sức khỏe < 70%), `alerts`, `upcomingBookings`, `recentPayments`.
- `devices`: tối đa 3 thiết bị (ưu tiên sức khỏe thấp) gồm tên, phòng, trạng thái, sức khỏe, tone, ngày bảo trì kế tiếp.
- `alerts`: cảnh báo từ nhắc bảo trì quá hạn/sắp tới (≤ 7 ngày) và thiết bị sức khỏe < 70%; mức `high`/`medium`, tối đa 5 mục; `stats.alerts` là tổng số cảnh báo.
- `upcomingBookings`: tối đa 4 lịch tab `upcoming` (PENDING_DISPATCH, ASSIGNED) kèm tổng số trong `stats.upcomingBookings`.
- `recentPayments`: tối đa 3 giao dịch gần nhất của các lịch thuộc khách + tổng số trong `stats.recentPayments`.

## 3. Cách ghép dữ liệu (module boundaries)

- `HomeOverviewModule` (module lá đặt trong vùng profile, đăng ký ở `AppModule`) import `ProfileModule`, `BookingModule`, `PaymentsModule`; không import `PaymentsModule` vào `ProfileModule` để tránh vòng `Profile -> Payments -> Booking -> Profile`.
- Profile: `ProfileService.listDevices/listReminders`; `HomeOverviewService` ghép dữ liệu; `buildHomeAlerts` là hàm thuần có unit test.
- Booking: thêm cổng công khai `getCustomerUpcomingOverview(customerId, limit)` (đếm + danh sách qua `listOwned`) và `getCustomerPaymentBookings(customerId)`; repository thêm `countOwned`, `findCustomerBookingRefs`, không đọc chéo bảng.
- Payments: thêm `RecentPaymentService` (export qua `index.ts`), lọc theo danh sách booking ID của chính khách do Booking cung cấp; repository thêm `countByBookingIds`, `findRecentByBookingIds`; tên dịch vụ lấy qua `CatalogService.getServiceSummaries`.
- Chỉ đọc dữ liệu nên không có thay đổi trạng thái/audit/outbox; không thêm migration.

## 4. Giao diện app

`mobile/src/features/customer/home/index.tsx` (NativeWind trên Tailwind 3.4.19, lucide 1.71.0):

- Hero tối: badge "Tổng quan HomeCare", câu tổng quan `X thiết bị đang được quản lý, Y cảnh báo cần chú ý.`, nút **Đặt dịch vụ**, **Xem thiết bị**, chuông thông báo.
- 4 thẻ thống kê: Thiết bị, Lịch hẹn, Cảnh báo, Thanh toán.
- 4 lối tắt: Đặt vệ sinh (Cleaning), Sửa chữa (Repair), Theo dõi (Tracking), Thanh toán (Payment).
- Các khối: Thiết bị trong nhà (thanh sức khỏe), Lịch dịch vụ sắp tới, Theo dõi kỹ thuật viên (mặc định chưa phân công), Cảnh báo thiết bị, Thanh toán gần đây, Gợi ý cho bạn (vị trí/thời tiết + thẻ gợi ý), footer.
- `useFocusEffect` gọi lại cả `/home/overview` và `/recommendations` mỗi lần màn được focus; kéo để làm mới; sau khi đặt lịch mới quay lại trang chủ, số lịch sắp tới tăng ngay. Có trạng thái tải, lỗi + Thử lại, rỗng bằng tiếng Việt.

## 5. Kiểm thử

- Unit: `backend/src/modules/profile/domain/home-alerts.spec.ts` — 3/3 pass (quá hạn/sắp tới/bỏ qua done/xa, thiết bị sức khỏe thấp, thứ tự ưu tiên).
- E2E: `backend/test/customer-home-overview.e2e-spec.ts` — 3/3 pass: 401/403 (KTV/admin), dữ liệu đúng của khách và không lộ dữ liệu khách khác (IDOR), đặt lịch mới qua `POST /bookings` thì `upcomingBookings` tăng ngay.
- UI app chưa được chụp ảnh so sánh prototype trong môi trường này; cần kiểm tra trực quan khi review.
