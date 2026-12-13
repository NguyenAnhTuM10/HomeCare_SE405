# Công nợ trên ứng dụng (HC-106, HC-107)

## Luồng khách hàng

Khi máy chủ từ chối tạo lịch với `CUSTOMER_DEBT_OVERDUE`, giữ thông tin đã điền, hiện tổng nợ và nút **Trả ngay** dẫn đến tab Thanh toán. Không tự tạo lại đơn sau khi trả nợ. Khách kiểm tra báo giá và xác nhận lại.

- `GET /payments/debts/me` trả các khoản đang mở của chính khách, gồm tiền dịch vụ, phí hủy muộn hoặc vắng mặt.
- Với từng khoản, `POST /payments/debts/:id/checkout` gửi `{ returnTo: 'MOBILE' }`. Đọc lại `GET /payments/:id` trước khi mở cổng.

## Luồng kỹ thuật viên

Từ Tổng quan, mở Thu nhập để xem số dư khả dụng, tiền đang chờ, tiền tạm giữ và các bút toán trong `GET /payments/earnings/me`.

- Cảnh báo sớm từ 80% hạn mức máy chủ trả về. Đây là ngưỡng hiển thị trên app. Quyết định tạm ngưng nhận việc lấy từ `dispatchSuspended`, kể cả khi khoản nợ đã giảm xuống dưới hạn mức.
- Khi còn nợ, `POST /payments/top-ups` gửi `{ returnTo: 'MOBILE' }`. Máy chủ tính toàn bộ số cần nạp. Đọc lại `GET /payments/top-ups/:id` trước khi mở cổng.
- `GET /payments/debts/reportable` chỉ liệt kê lịch của kỹ thuật viên đủ điều kiện sau 24 giờ. Nút **Chưa thu được** yêu cầu xác nhận trước khi gửi `POST /payments/debts/uncollected` với `{ bookingId }`.

## An toàn và đồng bộ

Mỗi lệnh POST có Idempotency-Key riêng. Giữ khóa khi mất kết nối hoặc máy chủ chưa xử lý xong. Chặn chạm lặp. App không gửi số tiền, chủ sở hữu hay trạng thái. Chỉ mở phiên đang chờ, chưa hết hạn và có số tiền khớp khi đọc lại. Deep link không xác nhận thanh toán. App đọc API khi trở lại màn hình và định kỳ trong 30 giây sau khi đóng cổng để chờ IPN. Thay đổi dữ liệu, ghi nhật ký và phát sự kiện thuộc về backend.

## Kiểm thử

- Jest kiểm tra ngưỡng cảnh báo, trạng thái tạm ngưng khi còn nợ ít và thời điểm hết hạn.
- Kiểm tra màn hình hẹp với hai vai trò. Khi thanh toán bị từ chối, giữ nguyên công nợ và cho thử lại.
- Kiểm tra trên thiết bị với cổng giả lập. Đóng cổng mà chưa trả tiền không làm mất nợ. Sau IPN thành công, kiểm tra quyền đặt lịch hoặc nhận việc.
