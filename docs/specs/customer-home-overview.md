# Spec: Trang chủ app khách + API tổng quan (HC-98)

- Vùng code: `mobile/src/features/customer/home/index.tsx`, `backend/src/modules/profile` (`home-overview.*`, `controller/home-overview.controller.ts`, `service/home-overview.service.ts`, `domain/home-alerts.ts`), `backend/src/modules/booking`, `backend/src/modules/payments`, `packages/shared/src/overview.ts`
- Trạng thái: đang chạy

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

Lead chốt 24/12/2026: HomeCare là cộng đồng chăm sóc nhà cửa (dịch vụ thợ, mạng xã hội, Chợ đồ mới và đồ cũ), nên trang chủ **không còn theo màn Tổng quan của prototype**. Dùng bộ giao diện `mobile/src/ui`. Tab đổi tên thành "Trang chủ".

`mobile/src/features/customer/home/`: `index.tsx` (màn), `home-parts.tsx` (các khối), `home-logic.ts` (hàm thuần). Thứ tự từ trên xuống:

1. Lời chào theo giờ, thời tiết (khi đã cho dùng vị trí), hộp thư, chuông.
2. **Việc của nhà mình**, tối đa ba dòng, việc gấp trước: thợ đang tới hoặc đang làm, hàng đã giao chờ xác nhận, đơn sắp hết giờ giữ, lịch sắp tới, đơn đang giao, máy cần bảo trì. Không có việc nào thì Nếp báo nhà đang yên ổn.
3. Tám lối tắt: Vệ sinh nhà, Sửa chữa, Mua đồ mới, Đồ cũ, Đăng bài, Bán đồ, Thiết bị, Hỏi trợ lý.
4. Video của mọi người: chạm bìa nào thì mục Cộng đồng phát từ video đó (`/customer/community?video=<id>`).
5. Đồ cho ngôi nhà: món mới lên Chợ, cả đồ mới và đồ cũ, không gồm món của mình. Không hiện hoa hồng với khách.
6. Mẹo từ cộng đồng: ba bài viết và ô mở màn đăng bài.
7. Nên làm cho nhà bạn: hai gợi ý dịch vụ của HC-43 kèm lý do. Chỉ hỏi quyền vị trí khi khách bấm "Gợi ý theo nơi tôi ở".
8. Máy trong nhà: ba máy cần để ý nhất.

Dữ liệu lấy từ `GET /home/overview`, `/orders/purchases`, `/community/posts`, `/market/items`, `/recommendations`, tải lại mỗi khi màn được mở. Mỗi khối tải riêng, khối lỗi thì ẩn; chỉ khi mọi khối lỗi mới hiện màn lỗi kèm nút thử lại. Thanh toán gần đây không còn ở trang chủ, xem ở tab Tài khoản.

## 5. Kiểm thử

- Unit: `backend/src/modules/profile/domain/home-alerts.spec.ts` — 3/3 pass (quá hạn/sắp tới/bỏ qua done/xa, thiết bị sức khỏe thấp, thứ tự ưu tiên).
- E2E: `backend/test/customer-home-overview.e2e-spec.ts` — 3/3 pass: 401/403 (KTV/admin), dữ liệu đúng của khách và không lộ dữ liệu khách khác (IDOR), đặt lịch mới qua `POST /bookings` thì `upcomingBookings` tăng ngay.
- Unit app: `home-logic.spec.ts` (thứ tự ưu tiên, đơn hết giờ giữ, ngày giờ và lời chào theo giờ Việt Nam). Trang chủ đã bấm thử trên bản web của app với khách có lịch, khách vừa mua hàng và khách chưa có việc nào.
