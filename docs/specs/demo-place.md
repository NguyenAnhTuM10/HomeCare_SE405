# Trình bày tại đây

- Module: `backend/src/modules/demo` · App: `mobile/src/features/demo` · Chỉ có khi `DEMO_TOOLS=true` (staging, máy dev)
- Bản đồ cho app: `backend/src/modules/tracking/map-tile.*`

## 1. Vì sao

Đơn mẫu đặt ở Quận 7, còn buổi trình bày ở chỗ khác. Thợ đứng cạnh khách nhưng hệ thống thấy cách nhau nhiều km: đơn không về máy đó, và app không bao giờ tự báo "đã đến" (cần GPS trong 100 m).

## 2. Cách dùng

Trên **cả hai điện thoại**, mở tab Tài khoản (khách) hoặc Hồ sơ (thợ), bấm **Trình bày tại đây**.

| Máy   | Điều xảy ra                                                                                        |
| ----- | -------------------------------------------------------------------------------------------------- |
| Khách | Có địa chỉ "Chỗ trình bày" làm mặc định; các đơn mẫu `HC-DEMO-` đang mở của chính khách dời về đây |
| Thợ   | Thêm quận này vào khu vực phục vụ, bật nhận việc, ghi vị trí mới nhất là chỗ đang đứng             |

Sau đó khách đặt lịch như thường: thợ đứng ngay đó được xếp lên đầu. Thợ nhận, bấm "Đang di chuyển", khoảng nửa phút sau app tự báo đã đến.

### Trình bày kiểm định đồ cũ

`pnpm db:demo` luôn để sẵn cho Khang một máy lạnh Daikin FTKC25 ở bước "Chưa kiểm định". Máy khách: **Tài khoản → Bán hàng → Đặt thợ kiểm định**, chọn giờ. Máy thợ (`TECH-088`): nhận việc, tới nơi, bấm bắt đầu, mở phiếu kiểm định, nộp phiếu và báo xong, thu tiền. Máy đạt thì Khang đặt giá và đăng lên Chợ.

## 3. Luật

1. Tắt `DEMO_TOOLS` thì route trả 404 và app không hiện nút. Production từ chối khởi động nếu bật.
2. Chỉ đổi dữ liệu của người bấm. Đơn thật, đơn đã xong và đơn mẫu của khách khác giữ nguyên.
3. Hai bên tính quận từ tọa độ bằng cùng một hàm nên luôn khớp. Không tra được tên đường thì vẫn dùng được.
4. Không nới luật nào: thợ phải đúng kỹ năng, không trùng lịch, còn hạn; "đã đến" vẫn cần hai lần GPS tin cậy trong 100 m.
5. Có audit `demo.bookings_moved` và `demo.technician_placed`.

`TECH-088` trong dữ liệu mẫu có ca đầu kết thúc trước 2 tiếng, nên còn rảnh để nhận ngay đơn khách vừa đặt.

## 4. API

- `GET /demo/place` → `{ enabled: true }` · `POST /demo/place` `{ lat, lng }` → `{ district, place, movedBookings }`. Vai trò: khách, thợ.
- `GET /map/tiles/:z/:x/:y` → ô bản đồ OpenStreetMap, nhớ 7 ngày trong Redis, mỗi tuần tối đa 2.000 ô để không lấn chỗ của phiên đăng nhập và hàng đợi. App lấy qua server vì có mạng di động không mở được thẳng máy chủ bản đồ.

## 5. Kiểm thử

`backend/test/demo-place.e2e-spec.ts` (hai máy, đơn của người khác, tắt công cụ, sai vai trò), `map-tile.service.spec.ts` (nhớ đệm, ảnh bị chặn, mất mạng).
