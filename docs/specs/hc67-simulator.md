# HC-67 · Mô phỏng lộ trình thợ

CLI dùng riêng cho API demo trên 127.0.0.1 (PORT mặc định 4000). Không chạy với NODE_ENV=production. Chỉ dùng dữ liệu thử vì các điểm GPS đi qua luồng thật và có thể kích hoạt thông báo đến nơi.

1. Build shared bằng `pnpm --filter @homecare/shared build`, chạy API local và worker. Dùng đơn thử đã được thợ nhận và chuyển sang EN_ROUTE. Tắt GPS từ thiết bị khác của thợ. Mở màn hình theo dõi của khách.
2. Đặt biến môi trường DEMO_TOKEN bằng access token của thợ được giao. Thay UUID và tọa độ dưới đây cho đúng đơn. Điểm cuối là vị trí đặt dịch vụ (ví dụ 10.77,106.7).
3. Chạy từ gốc repo, quan sát marker, ETA và trạng thái đến nơi. Ctrl+C để dừng, các điểm đã gửi vẫn có hiệu lực. Xóa biến DEMO_TOKEN sau demo.

```sh
pnpm --filter @homecare/backend demo:route bf13e88a-36ba-45ca-8b57-d51a6137e8fa 10.773,106.702 10.771,106.702 10.77,106.7
```

Nhận 2–100 cặp lat,lng theo thứ tự. Nội suy thẳng từng đoạn tối đa khoảng 40 m/bước. Gửi ngay điểm đầu, chờ 5,5 giây giữa các lần gửi. Kiểm tra GET jobs/:bookingId trước mỗi POST location. Dừng khi ARRIVED, hết đường hoặc gặp lỗi (gồm 403 sai vai trò, 404 khác thợ, 409 sai trạng thái). Mã thoát 0 chỉ khi nhận ARRIVED. Nếu vừa có GPS khác, dùng đơn mới để tránh giới hạn tốc độ.

Dùng lại TrackingService và BookingTransitionService cho geofence, lịch sử, audit và outbox trong giao dịch chuyển trạng thái hiện có. Không thêm endpoint, quyền hay màn hình.
