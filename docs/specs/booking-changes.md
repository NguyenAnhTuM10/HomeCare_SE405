# Hủy và đổi lịch (HC-71)

Áp dụng mục 5.7 của [luồng nghiệp vụ](luong-nghiep-vu.md) và BKG-6, BKG-7 trong [rà soát](../review/2026-11-23-ra-soat-nghiep-vu.md). HC-91 và HC-104 dùng hợp đồng bên dưới. Phần thu nợ thuộc HC-106.

## Hợp đồng API

| Tuyến                               | Vai trò           | Body                                      | Thành công                                                           |
| ----------------------------------- | ----------------- | ----------------------------------------- | -------------------------------------------------------------------- |
| `POST /bookings/:id/cancel`         | Khách sở hữu lịch | `{ reason?: string }`, tối đa 500 ký tự   | `200` với `bookingId, status, version, cancellationFee`              |
| `POST /bookings/:id/reschedule`     | Khách sở hữu lịch | `{ scheduledStart: ISO 8601 có múi giờ }` | `200` với `bookingId, status, version, scheduledStart, scheduledEnd` |
| `POST /technician/jobs/:id/no-show` | KTV đang được gán | `{ reason?: string }`, tối đa 500 ký tự   | Cùng dạng kết quả hủy                                                |

Cả ba tuyến POST yêu cầu `Idempotency-Key`. Dữ liệu sai trả `VALIDATION_FAILED`. Sai vai trò trả `FORBIDDEN`. Sai chủ lịch hoặc KTV trả `NOT_FOUND`. Trạng thái không hợp lệ trả `BOOKING_INVALID_TRANSITION`. Không đủ thời gian hoặc bằng chứng trả `BOOKING_GUARD_FAILED`. Giờ mới ngoài cửa sổ đặt lịch trả `BOOKING_TIME_INVALID`. Xung đột phiên bản trả `BOOKING_VERSION_CONFLICT`.

`PUT /technician/jobs/:id/status` với mã `CUSTOMER_NO_SHOW` dùng chung điều kiện kiểm tra. Phản hồi tiếp tục gồm `bookingId, status, version`. Lịch đã hủy không thể tạo thêm khoản phí. Khi gửi lại đúng yêu cầu và key, API phát lại phản hồi đã lưu.

## Luật và dữ liệu

- Chưa có KTV nhận việc thì khách hủy lúc nào cũng không mất phí, vì không KTV nào bị thiệt. Khi đã có KTV, hủy trước ít nhất 2 giờ và trước khi KTV xuất phát miễn phí. Trong 2 giờ cuối hoặc khi KTV đã xuất phát, áp phí cấu hình `BOOKING_LATE_CANCELLATION_FEE_VND` (mặc định 30.000 đồng). Làm tròn phần 80% của KTV đến đồng gần nhất, phần còn lại thuộc sàn. Hủy do không tìm được KTV hoặc KTV không còn nhận việc miễn phí và trả lượt voucher.
- Đổi lịch chỉ khi còn ít nhất 2 giờ và lịch chưa xuất phát. Giờ mới dùng cửa sổ đặt lịch 2 giờ đến 30 ngày. Giữ mã, thời lượng, giá, dịch vụ, địa chỉ và lượt voucher. Nếu KTV bận, bỏ gán và chuyển về `PENDING_DISPATCH`. Offer chờ của giờ cũ hết hiệu lực khi đổi lịch hoặc hủy. Gửi lại đúng giờ hiện tại không đổi version hay offer. API nhận việc và API đổi lịch cùng khóa lịch của KTV trước khi kiểm tra trùng giờ.
- Báo khách vắng yêu cầu lịch `ARRIVED`, đã qua ít nhất 15 phút kể từ mốc đến và có tin nhắn của KTV trong chat của chính lịch kể từ mốc đó. Mốc đến thủ công phải được admin duyệt. Máy chủ đọc bằng chứng từ support và lưu ID tin nhắn cùng mốc đến vào audit. App chỉ gửi lý do tùy chọn.

## Sự kiện

Ghi thay đổi lịch, lịch sử, audit và outbox trong một giao dịch. Version bảo vệ trước thao tác đồng thời. Ghi thêm `booking.cancellation_fee_assessed` cho phí dương, gồm `bookingId, customerId, technicianId, amount, technicianShare, platformShare, reasonCode, assessedAt`. HC-106 dùng `bookingId` để chống ghi nợ trùng khi nhận lại sự kiện. Thu phí thành công mới cho phép ghi có KTV qua luồng thanh toán.

`booking.rescheduled` gồm lịch cũ, lịch mới, version, KTV cũ/mới và cờ `redispatchRequired`. HC-51/56 dùng sự kiện này để điều phối lại khi cờ bật, booking còn ở `PENDING_DISPATCH` và version còn hiệu lực. Khi tạo offer cho version mới, worker phải khóa booking và kiểm tra trạng thái cùng version trong giao dịch. Thay đổi trạng thái vẫn phát `booking.status_changed`.

## Kiểm thử

Unit test bao phủ các mốc 2 giờ, 15 phút và chia phí nguyên đồng. E2E kiểm quyền, giờ không hợp lệ, timeout và bằng chứng khách vắng, giữ lịch hoặc điều phối lại, không phát hai khoản phí khi gửi lại.
