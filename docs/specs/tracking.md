# HC-47 · Theo dõi thợ đang đến

Chỉ TECHNICIAN đang được gán cho booking EN_ROUTE hoặc IN_PROGRESS. Cả hai đường vào dùng cùng khóa hàng booking và cùng hạn mức. Không chuyển trạng thái. HC-52 xử lý geofence, [HC-92](hc92-background-gps.md) điều chỉnh GPS nền theo pin và tốc độ.

- Socket.IO /realtime nhận technician.location.update theo locationUpdateSchema (bookingId, lat, lng, recordedAt epoch ms, accuracy mét và mocked tùy chọn). Ack {ok:true} hoặc {ok:false,code,message}.
- POST /api/v1/technician/jobs/:bookingId/location dùng technicianJobLocationSchema với recordedAt ISO UTC, accuracy có thể null. Giữ phản hồi 201 hiện hành.
- Giới hạn 10 yêu cầu mỗi 5 giây theo thợ trước khi đọc booking. Bỏ qua điểm trùng/cũ. Giờ đo nhanh hơn server tới 10 giây vẫn nhận và ghi theo giờ server, vì đồng hồ hai máy hiếm khi khớp từng giây. Nhanh hơn 10 giây hoặc cũ quá 120 giây: 400 LOCATION_TIME_INVALID, app nhắc thợ chỉnh giờ điện thoại. Giới hạn một điểm mới mỗi 5 giây theo booking và thợ (429 RATE_LIMITED). Sai vai trò 403, khác thợ 404, sai trạng thái 409.
- Redis lưu vị trí trực tiếp độc lập với lịch sử lấy mẫu. Nếu PostgreSQL lỗi lúc commit sau khi Redis đã ghi, điểm có thể còn trong Redis đến khi hết TTL dù khách chưa nhận sự kiện.
- Redis tracking:{bookingId}:{technicianId} TTL 120 giây giữ điểm cuối và mốc tin cậy. PostgreSQL location_pings lưu điểm đầu rồi cách ít nhất 30 giây theo giờ nhận. Đọc mẫu gần nhất nếu cache thiếu.
- Gắn flagged nếu mocked hoặc vượt 50 m/s so với điểm tin cậy theo khoảng thời gian ngắn hơn giữa đồng hồ máy và server. Điểm bị gắn cờ không dùng xác nhận đến thủ công, không làm mốc và không phát cho khách.
- Sau commit phát technician.location riêng cho user của khách đặt lịch. Payload gồm bookingId, lat, lng, at (ISO UTC), etaSeconds (làm tròn lên từ khoảng cách Haversine với vận tốc giả định 25 km/h, chưa tính giao thông).
