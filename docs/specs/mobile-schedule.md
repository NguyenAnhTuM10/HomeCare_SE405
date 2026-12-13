# HC-91: Lịch của tôi trên app khách

- Module: booking · App Expo · [HC-91](https://se405.atlassian.net/browse/HC-91)
- Hợp đồng: [Booking API](booking.md), [hủy/đổi lịch](booking-changes.md), [thanh toán](payments.md).

## Mục tiêu và hành trình

Tab **Lịch của tôi** hiển thị bốn nhóm: Sắp tới (`PENDING_DISPATCH`, `ASSIGNED`), Đang làm (`EN_ROUTE`, `ARRIVED`, `IN_PROGRESS`, `WORK_DONE`), Đã xong (`COMPLETED`), Đã hủy (`CANCELLED`). Thứ tự và phân trang do API quyết định. Khách chọn một thẻ để xem dịch vụ, thời gian, địa chỉ, KTV, giá chốt và thanh toán. Khi KTV xuất phát, khách có lối vào HC-49. Thanh toán đi tới màn HC-38.

## API và lỗi

| Tác vụ                 | API                                            | Dữ liệu app dùng                                                                    |
| ---------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------- |
| Tải tab                | `GET /bookings?tab=...&cursor=...`             | `BookingListResponse`, tải thêm bằng `nextCursor`                                   |
| Chi tiết               | `GET /bookings/:id`                            | `BookingDetail`, gồm `technician: { id, name } \| null`                             |
| Phương thức thanh toán | `GET /payments/booking/:id`                    | `payment.method`, hoặc chưa chọn                                                    |
| Hủy                    | `POST /bookings/:id/cancel`                    | `{ reason? }`, `Idempotency-Key`; hiển thị `cancellationFee.amount` sau khi API trả |
| Đổi lịch               | `POST /bookings/:id/reschedule`                | `{ scheduledStart }`, `Idempotency-Key`; tải lại chi tiết sau khi thành công        |
| Xác nhận hài lòng      | `POST /payments/earnings/confirm-satisfaction` | `{ bookingId }`, `Idempotency-Key`                                                  |

Lỗi quyền/sở hữu được API trả `FORBIDDEN` hoặc `NOT_FOUND`. Cursor hết hiệu lực trả `VALIDATION_FAILED`; app tải lại trang đầu. `BOOKING_INVALID_TRANSITION`, `BOOKING_GUARD_FAILED`, `BOOKING_VERSION_CONFLICT`, `EARNING_NOT_READY`, `EARNING_HELD` được hiển thị và app tải lại trạng thái. Lỗi kết nối giữ key của cùng yêu cầu để thử lại.

## Dữ liệu và quy tắc chống bypass

Không thêm bảng hoặc migration. Booking chỉ trả tên và id của KTV được gán, lấy sau khi kiểm chủ lịch qua module identity; không trả liên hệ cá nhân. Tất cả giá, phí hủy, trạng thái và chủ sở hữu do máy chủ quyết định. App chỉ gửi lý do hoặc giờ mới; không gửi phí, KTV, version hay giá. Hủy chỉ hiện ở `PENDING_DISPATCH`, `ASSIGNED`, `EN_ROUTE`, `ARRIVED`. Đổi lịch chỉ hiện ở `PENDING_DISPATCH`/`ASSIGNED` khi còn ít nhất 2 giờ; giờ mới từ 2 giờ đến 30 ngày theo giờ Việt Nam. Nút thanh toán chỉ hiện khi `WORK_DONE` và `UNPAID`. Xác nhận hài lòng chỉ hiện khi `COMPLETED`, `PAID` và đơn trả qua cổng (`GATEWAY`): đơn tiền mặt không có khoản thu nhập đang giữ nên máy chủ luôn trả `EARNING_NOT_READY`. API vẫn kiểm lại toàn bộ điều kiện tại thời điểm xử lý.

## Sự kiện và phụ thuộc

HC-91 không tự phát sự kiện. API hủy, đổi lịch và xác nhận hài lòng tiếp tục ghi audit/outbox theo module sở hữu. Route HC-49 hiện là màn chờ; nút Theo dõi chuyển kèm `bookingId` để màn tracking hoàn thiện dùng. Xác nhận hài lòng giải ngân sớm thu nhập KTV, không đổi trạng thái booking.

## Kiểm thử

- Unit app: ánh xạ đủ trạng thái vào tab, hành động theo trạng thái/giờ, nối trang không lặp.
- Unit API: tra tên KTV sau khi kiểm sở hữu; lịch chưa gán trả `null`; không lộ email.
- `pnpm --filter @homecare/mobile lint`, `typecheck`, `test --runInBand`; backend lint/typecheck và unit booking.
