# Spec: Theo dõi thợ và GPS

- Module: `tracking` (chạy trong module `technician`) · App: `mobile/src/lib/location`, `mobile/src/features/customer/tracking` · Trạng thái: đang chạy

## 1. Thợ gửi vị trí

Chỉ thợ được gán, khi lịch ở `EN_ROUTE` hoặc `IN_PROGRESS`. Hai đường vào dùng chung một bộ luật: `POST /technician/jobs/:id/location` và sự kiện Socket.IO `technician.location.update`.

- Tối đa 10 yêu cầu mỗi 5 giây, một điểm mới mỗi 5 giây. Điểm trùng hoặc cũ hơn bị bỏ qua.
- Giờ đo nhanh hơn server quá 10 giây hoặc cũ quá 120 giây: `LOCATION_TIME_INVALID`, app nhắc chỉnh giờ điện thoại.
- **GPS giả:** máy báo giả lập, hoặc nhảy nhanh hơn 50 m/s so với điểm tin cậy trước. Điểm bị gắn cờ không gửi cho khách, không dùng để báo đến.
- Redis giữ điểm mới nhất 120 giây; `location_pings` lưu mẫu cách nhau ít nhất 30 giây.

## 2. Tự báo đã đến

Lịch `EN_ROUTE` chuyển sang `ARRIVED` khi có **hai điểm liên tiếp** còn mới, không bị gắn cờ, sai số tối đa 100 m, và điểm mới nhất cách địa chỉ tối đa 100 m. Thợ đứng yên gửi mỗi 15 đến 30 giây nên thường mất khoảng nửa phút.

**Thợ cũng tự bấm "Xác nhận đã đến nơi" được**, lúc nào cũng được khi đang `EN_ROUTE`: không cần GPS, không xét khoảng cách, không giới hạn số lần. Lần bấm tay ghi `manualArrival = true`, và admin phải duyệt thì thợ mới báo khách vắng (có thu phí) được.

## 3. Khách xem bản đồ

`GET /bookings/:id/tracking`, tải lại mỗi 5 giây khi thợ đang tới. Trả điểm hẹn, vị trí thợ (hoặc `null`) và các mốc thời gian. Giờ dự kiến tới tính theo đường chim bay ở 25 km/h, chưa tính kẹt xe. Thợ đến nơi thì ẩn bản đồ.

Ô bản đồ OpenStreetMap lấy qua `GET /map/tiles/:z/:x/:y` ([demo-place.md](demo-place.md) mục 4).

## 4. GPS chạy nền trên Android

Cần bản build riêng, không chạy trong Expo Go. App chọn một lịch để gửi: `EN_ROUTE` trước, rồi `IN_PROGRESS`.

| Tốc độ                  | Gửi mỗi |
| ----------------------- | ------- |
| Từ 5 m/s                | 6 giây  |
| Từ 1 m/s, hoặc không rõ | 15 giây |
| Dưới 1 m/s              | 30 giây |
| Pin từ 20% trở xuống    | 60 giây |

Không lưu tọa độ để gửi bù. Dừng khi hết việc, đăng xuất hoặc mất quyền. Tab Vị trí nói rõ đang thiếu gì: GPS tắt, chưa cấp quyền "Luôn cho phép", mất mạng, hay đang chờ tín hiệu.

## 5. Bản đồ cho admin

`/admin/live`, `GET /admin/live`: vị trí mới nhất của thợ đang đi hoặc đang làm, tải lại mỗi 5 giây. Không trả thông tin khách.

## 6. Giả lập đường đi khi không có điện thoại

Chỉ chạy với API trên `127.0.0.1`. Đặt `DEMO_TOKEN` là access token của thợ, rồi:

```sh
pnpm --filter @homecare/backend demo:route <bookingId> 10.773,106.702 10.771,106.702 10.77,106.7
```

Có điện thoại thật thì dùng [Trình bày tại đây](demo-place.md).

## 7. Kiểm thử

Unit `tracking.service.spec.ts`, `map-tile.service.spec.ts`, `mobile/src/lib/location`; `main-flow.e2e`.
