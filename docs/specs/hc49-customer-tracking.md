# HC-49 · Theo dõi kỹ thuật viên

Từ chi tiết lịch đang di chuyển, khách mở `/customer/tracking?bookingId=…`. Màn hình gọi `GET /api/v1/bookings/:id/tracking` ngay khi mở và sau mỗi 5 giây kể từ lần tải xong trong trạng thái `EN_ROUTE`. Dừng khi rời màn hình, app xuống nền hoặc trạng thái thay đổi. Khi trở lại, tải lại ngay.

- Chỉ CUSTOMER đã đăng nhập. Lọc theo ID booking và ID từ phiên. Thiếu phiên trả 401, sai vai trò 403, lịch không tồn tại hoặc của khách khác 404, UUID sai 400. Phản hồi riêng tư, không lưu cache.
- Hợp đồng `customerTrackingSchema` trong shared gồm mã lịch, trạng thái, điểm hẹn, vị trí có thể null và các mốc chuyển trạng thái thực theo thời gian tăng dần. Không trả thông tin người thao tác hoặc metadata nội bộ. API chỉ đọc, không chuyển trạng thái hay ghi lịch sử, audit, outbox.
- Bản đồ OpenStreetMap tự căn khung điểm hẹn và thợ. Chỉ lấy điểm [HC-47](tracking.md) của thợ hiện tại khi đang đến, không bị gắn cờ và trong vòng 120 giây. ETA theo đường chim bay ở 25 km/h, chưa tính giao thông. App trừ thời gian yêu cầu khỏi `validForMs` để tự ẩn vị trí và ETA ngay cả khi mất mạng.
- Chưa có điểm hợp lệ thì hiện điểm hẹn và chờ GPS. Khi thợ đến, ẩn bản đồ và giữ tiến trình. Không dựng mốc dự kiến.

## Kiểm thử thủ công

1. Đăng nhập bằng khách của booking, mở theo dõi trước và sau khi thợ gửi GPS. So sánh thời gian và các mốc với lịch sử booking.
2. Gửi hai điểm hợp lệ cách nhau ít nhất 5 giây. Kiểm tra biểu tượng thợ và ETA cập nhật. Gửi GPS giả rồi ngắt mạng để kiểm tra ẩn điểm và tải lại.
3. Chuyển sang ARRIVED, thử mở lại bằng khách khác và tài khoản thợ. Kiểm tra không lộ vị trí.
