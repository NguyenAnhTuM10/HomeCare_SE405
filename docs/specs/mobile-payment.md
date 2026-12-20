# Spec — Thanh toán trên app khách

- HC-38 · Gói 1 · [HC-36 và HC-105](payments.md) · [ADR-0009](../adr/0009-thanh-toan-khi-hoan-thanh-va-so-cai-ktv.md)

## Luồng và giá

Tab Thanh toán liệt kê các lịch của khách ở WORK_DONE, chưa trả tiền. Khách chọn lịch để xem tiền dịch vụ, phí dịch vụ đã chốt, giảm giá và tổng T từ API chi tiết lịch. Hai phương thức dùng cùng T. Lịch chưa đủ điều kiện chỉ hiện trạng thái, còn lịch đã trả hiện kết quả đã lưu.

- Qua app: yêu cầu checkout với mã lịch và Idempotency-Key, rồi mở URL cổng thử trong trình duyệt của ứng dụng. Sau khi trả về hoặc đóng trình duyệt, app đọc lại booking và giao dịch mới nhất. Khách có thể làm mới trạng thái khi IPN đang chờ; khi giao dịch hết hạn, bị hủy hoặc thất bại, có thể mở lượt mới.
- Tiền mặt: khách trả T cho kỹ thuật viên. Khi kỹ thuật viên báo đã thu, khách có thể xác nhận đã trả hoặc báo chưa trả. App hiển thị hạn tự xác nhận và kết quả API; phản hồi phủ nhận giữ lịch ở WORK_DONE theo HC-105.

## API và chống bypass

- GET /api/v1/bookings?tab=active và GET /api/v1/bookings/:id cung cấp lịch và giá đã chốt.
- GET /api/v1/payments/booking/:bookingId trả giao dịch mới nhất của chính chủ, hoặc null nếu chưa có giao dịch. Vai trò sai nhận 403 FORBIDDEN; lịch của khách khác hoặc không tồn tại nhận 404 NOT_FOUND; UUID sai nhận 400 VALIDATION_FAILED.
- POST /api/v1/payments nhận thêm tùy chọn strict returnTo: MOBILE. Backend ký URL với đích homecare://customer/payment?bookingId=UUID cố định cho app. Sandbox cung cấp nút quay về bằng deep link sau khi gửi hoặc lên lịch gửi IPN. App chỉ dùng mã lịch để điều hướng và đọc lại API có xác thực.
- POST /api/v1/payments/cash/confirm nhận bookingId, paid và Idempotency-Key như HC-105. Mọi lệnh nghiệp vụ dùng kiểm tra chủ sở hữu và điều kiện hiện hành phía server.

### Kết luận khoản tiền mặt bị lệch (PAY-6)

- App đọc `payment.cashDecision` từ GET /api/v1/payments/booking/:bookingId. Khoản CASH ở trạng thái FAILED với kết luận null khóa chọn phương thức và tự tải lại mỗi 5 giây khi màn đang mở và app hoạt động, kể cả lúc khiếu nại chưa được tạo.
- Kết luận UNPAID mở lại phương thức qua cổng, kể cả khi khiếu nại gộp vẫn mở. Khi API ghi nhận khoản đã trả, app hiện đã thanh toán.
- Thẻ Thu tiền của thợ tiếp tục tải lại ở trạng thái CASH_UNPAID, ẩn nút báo thu tiền mặt và hướng dẫn báo nợ ở mục Thu nhập sau 24 giờ kể từ lúc xong việc. Máy chủ kiểm tra điều kiện báo nợ.

Không thay đổi dữ liệu, chuyển trạng thái, audit hoặc Outbox. IPN và lệnh xác nhận tiền mặt giữ nguyên các transaction của HC-36/HC-105.

## Kiểm thử

Kiểm quyền và mã lỗi của API đọc giao dịch theo lịch, đích mobile có chữ ký và giới hạn giao thức tại sandbox. Kiểm màn hình với lịch chưa xong, việc đã xong, IPN trễ, hủy, hết hạn, tiền mặt chờ xác nhận và đã thanh toán. Trên development build mở checkout bằng sandbox mà thiết bị truy cập được, hoàn tất bằng VietQR hoặc thẻ test, chọn “Quay lại HomeCare” và làm mới khi chọn kịch bản IPN trễ.
