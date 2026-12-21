# Spec — Thanh toán trên app khách

- HC-38 · Gói 1 · [HC-36 và HC-105](payments.md) · [ADR-0009](../adr/0009-thanh-toan-khi-hoan-thanh-va-so-cai-ktv.md)

## Luồng và giá

Tab Thanh toán liệt kê các lịch của khách ở WORK_DONE, chưa trả tiền. Khách chọn lịch để xem tiền dịch vụ, phí dịch vụ đã chốt, giảm giá và tổng T từ API chi tiết lịch. Hai phương thức dùng cùng T. Lịch chưa đủ điều kiện chỉ hiện trạng thái, còn lịch đã trả hiện kết quả đã lưu.

- Qua app: yêu cầu checkout với mã lịch và Idempotency-Key, rồi mở URL cổng thử trong trình duyệt của ứng dụng. Sau khi trả về hoặc đóng trình duyệt, app đọc lại booking và giao dịch mới nhất. Khách có thể làm mới trạng thái khi IPN đang chờ; khi giao dịch hết hạn, bị hủy hoặc thất bại, có thể mở lượt mới.
- Tiền mặt. Khách thấy “Vui lòng trả {T} cho kỹ thuật viên. Kỹ thuật viên sẽ ghi nhận trên ứng dụng của họ.” Khi KTV xác nhận, lịch chuyển ngay sang COMPLETED / PAID. Màn đang mở tự tải lại mỗi 5 giây cho đến khi đã thanh toán. Với giao dịch CASH đã trả, app hiện “Kỹ thuật viên đã ghi nhận tiền mặt.” và nút “Báo sai thông tin” mở /customer/support-chat với bookingId.

## API và chống bypass

- GET /api/v1/bookings?tab=active và GET /api/v1/bookings/:id cung cấp lịch và giá đã chốt.
- GET /api/v1/payments/booking/:bookingId trả giao dịch mới nhất của chính chủ, hoặc null nếu chưa có giao dịch. Vai trò sai nhận 403 FORBIDDEN; lịch của khách khác hoặc không tồn tại nhận 404 NOT_FOUND; UUID sai nhận 400 VALIDATION_FAILED.
- POST /api/v1/payments nhận thêm tùy chọn strict returnTo: MOBILE. Backend ký URL với đích homecare://customer/payment?bookingId=UUID cố định cho app. Sandbox cung cấp nút quay về bằng deep link sau khi gửi hoặc lên lịch gửi IPN. App chỉ dùng mã lịch để điều hướng và đọc lại API có xác thực.

## Kiểm thử

Kiểm quyền và mã lỗi của API đọc giao dịch theo lịch, đích mobile có chữ ký và giới hạn giao thức tại sandbox. Kiểm màn hình với lịch chưa xong, việc đã xong, IPN trễ, hủy, hết hạn, đang chờ trả tiền mặt và KTV vừa ghi nhận thu thành công. Trên development build mở checkout bằng sandbox mà thiết bị truy cập được, hoàn tất bằng VietQR hoặc thẻ test, chọn “Quay lại HomeCare” và làm mới khi chọn kịch bản IPN trễ.
