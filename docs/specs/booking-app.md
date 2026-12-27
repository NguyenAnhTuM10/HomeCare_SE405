# Spec: Đặt lịch trên app khách

- Module: `booking` · App: `mobile/src/features/customer/{booking,cleaning,repair,schedule}` · Trạng thái: đang chạy
- Luật chung: [luong-nghiep-vu.md](luong-nghiep-vu.md) mục 5. API tạo và đọc lịch: [booking.md](booking.md). Cách tính giá: [quote.md](quote.md)

App chỉ gửi mã lựa chọn, giờ và ghi chú. Giá, phí, chủ sở hữu và trạng thái do server quyết định. Mọi POST dưới đây cần `Idempotency-Key`; mất mạng thì gửi lại đúng khóa cũ.

## 1. Đặt lịch

1. Chọn nhóm và dịch vụ. Vệ sinh có **combo** ở đầu danh sách (mã `combo-`, nhãn tiết kiệm lấy từ `demandLabel`) và dịch vụ thêm. Sửa chữa hiện giá trọn gói và chọn mức khẩn.
2. Chọn ngày, giờ Việt Nam: từ 2 giờ tới 30 ngày nữa. Máy chủ trình bày có thêm ô **Ngay bây giờ** ([demo-place.md](demo-place.md)).
3. Chọn địa chỉ đã lưu, hoặc thêm mới bằng ghim trên bản đồ. "Dùng vị trí hiện tại" tự điền đường và quận gần nhất, khách sửa lại được, và phải xác nhận ghim trước khi lưu.
4. Có thể ưu tiên một thợ quen. Có thể nhập mã ưu đãi.
5. Xem bảng giá server trả về (`POST /quotes`) rồi xác nhận (`POST /bookings`).
6. Biên nhận hỏi **Trả ngay qua app** hay **Trả sau**. Đã trả trước thì nút trả tiền ẩn đi, chi tiết lịch ghi "Đã thanh toán".

Đổi ngày, giờ hoặc địa chỉ thì phải chọn lại thợ. Còn nợ thì server trả `CUSTOMER_DEBT_OVERDUE`; app giữ thông tin đã điền và đưa tới màn trả nợ.

## 2. Lịch của tôi

| Nhóm     | Trạng thái                                        |
| -------- | ------------------------------------------------- |
| Sắp tới  | `PENDING_DISPATCH`, `ASSIGNED`                    |
| Đang làm | `EN_ROUTE`, `ARRIVED`, `IN_PROGRESS`, `WORK_DONE` |
| Đã xong  | `COMPLETED`                                       |
| Đã hủy   | `CANCELLED`                                       |

Nút hiện theo trạng thái, server vẫn kiểm lại: trả qua app khi chưa trả và lịch chưa đóng (kiểm định thì đợi `WORK_DONE`); xác nhận hài lòng khi đã xong và trả qua cổng (tiền mặt không có khoản nào đang giữ).

## 3. Hủy, đổi lịch, khách vắng

| Tuyến                               | Ai             | Body                 |
| ----------------------------------- | -------------- | -------------------- |
| `POST /bookings/:id/cancel`         | Khách chủ lịch | `{ reason? }`        |
| `POST /bookings/:id/reschedule`     | Khách chủ lịch | `{ scheduledStart }` |
| `POST /technician/jobs/:id/no-show` | Thợ được gán   | `{ reason? }`        |

- **Hủy miễn phí** khi chưa có thợ nhận, hoặc còn ít nhất 2 giờ và thợ chưa đi. Ngoài ra mất phí `BOOKING_LATE_CANCELLATION_FEE_VND` (mặc định 30.000đ): 80% cho thợ, 20% cho sàn. Đã trả trước thì phí trừ vào tiền đó, phần còn lại về Ví ngay lúc hủy.
- **Đổi lịch** khi còn ít nhất 2 giờ và thợ chưa đi. Giữ mã, giá, địa chỉ, mã ưu đãi. Thợ cũ bận giờ mới thì điều phối lại.
- **Khách vắng:** đã đến ít nhất 15 phút và có tin nhắn của thợ trong chat từ lúc đến.
- Lỗi: `BOOKING_INVALID_TRANSITION`, `BOOKING_GUARD_FAILED`, `BOOKING_TIME_INVALID`, `BOOKING_VERSION_CONFLICT`.
- Sự kiện: `booking.cancellation_fee_assessed` (ghi nợ, chống trùng theo `bookingId`), `booking.rescheduled` (có cờ `redispatchRequired`).

## 4. Báo giá sửa trong ca kiểm định đồ cũ

Vệ sinh và sửa chữa có giá cố định, gửi báo giá sẽ nhận 409 `BOOKING_GUARD_FAILED`. Chỉ ca kiểm định (`INSPECTION`) còn dùng các tuyến này, sau khi phiếu không đạt; luật ở [resale.md](resale.md) mục 6.2.

1. `GET /repair-items`: hạng mục và khung giá.
2. `POST /bookings/:id/quote-photos` (`photo`) trả `photoId`.
3. `POST /bookings/:id/quotes` `{ lines: [{ code, price }], note, photos }`. Mỗi lịch chỉ một báo giá đang chờ.
4. Khách xem `GET /bookings/:id/quotes`, trả lời `POST …/quotes/:quoteId/decision` `{ approved }`. Quyết định rồi thì không sửa.

## 5. Đánh giá và đặt lại

- `POST /bookings/:id/review` `{ stars, comment?, details? }`: một lần, chỉ lịch đã xong và đã trả. Điểm thợ là trung bình mọi đánh giá thật. Từ 2 sao trở xuống hoặc có mục không đạt thì tự mở yêu cầu hỗ trợ ([support.md](support.md) mục 3.1).
- **Đặt lại thợ này:** từ lịch đã xong. Server chỉ nhận thợ ưu tiên nếu khách từng hoàn thành lịch với người đó. Thợ quen được mời đầu tiên; bận hoặc từ chối thì điều phối như thường.

## 6. Kiểm thử

`booking.e2e`, `booking-changes.e2e`, `quote.e2e`, `booking-overlap.e2e`; unit trong `mobile/src/features/customer`.
