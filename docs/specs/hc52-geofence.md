# HC-52 · Tự báo đã đến

Server xử lý chung GPS HTTP và WebSocket của KTV được gán theo HC-47.
Chỉ đơn EN_ROUTE được tự chuyển sang ARRIVED. Hai điểm liên tiếp phải
còn mới (tối đa 120 giây), không bị gắn cờ và có sai số tối đa 100 m.
Điểm mới nhất phải cách địa chỉ đơn tối đa 100 m theo Haversine.
Điểm đầu có thể ở ngoài hoặc trong vùng. Điểm gửi lại không được tính.
Kiểm tra từng điểm được chấp nhận, kể cả giữa hai lần lưu mẫu 30 giây.

Trong transaction khóa đơn, SYSTEM chuyển trạng thái, tăng version, ghi lịch sử,
audit và outbox booking.status_changed để thông báo cho khách. HTTP trả trạng thái
mới. Không phát thêm vị trí cho khách khi đã đến.

Client chỉ gửi GPS theo schema strict. Yêu cầu báo tay dùng luồng riêng hiện có,
cần điểm mới nhất hợp lệ với sai số trên 100 m và được gắn cờ manualArrival
cho admin. Thiếu sai số không đủ điều kiện cho cả hai cách.
Hủy từ ARRIVED ghi cancelledAfterArrival=true trong lịch sử và audit.
