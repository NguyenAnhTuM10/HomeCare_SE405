# Spec: App kỹ thuật viên

- Module: `technician`, `booking`, `dispatch`, `payments` · App: `mobile/src/features/technician` · Trạng thái: đang chạy
- Luật chung: [luong-nghiep-vu.md](luong-nghiep-vu.md) mục 6. Gửi vị trí: [tracking.md](tracking.md). Lời mời trên thông báo đẩy: [technician-offer-push.md](technician-offer-push.md)

Danh tính thợ luôn lấy từ access token. Việc của thợ khác trả `404`, sai vai trò trả `403`.

## 1. Tổng quan và nhận việc

- `GET /technician/me`: thông tin, khu vực, điểm, trạng thái nhận việc, lịch đang xử lý trong ngày.
- `PATCH /technician/me/online` `{ isOnline }`: bật tắt nhận việc. Gửi lại cùng giá trị không sinh sự kiện. Tắt thì vẫn làm nốt việc đã nhận, lời mời cũ bị ẩn. Bật không gỡ được tạm ngưng do nợ.
- Tạm ngưng do nợ (`dispatchSuspended`) khác với khóa tài khoản: thợ vẫn đăng nhập để nạp tiền.

## 2. Danh sách và chi tiết việc

`GET /technician/jobs?status&limit&cursor` trả lời mời còn hạn và việc đang xử lý; lịch đã xong hoặc đã hủy chỉ trả khi lọc đúng trạng thái. `GET /technician/jobs/:id` cùng phạm vi.

| Giai đoạn                           | Thợ thấy gì về khách               |
| ----------------------------------- | ---------------------------------- |
| Lời mời                             | Dịch vụ, giờ, quận, phường         |
| Từ lúc nhận tới 24 giờ sau khi xong | Tên, địa chỉ đầy đủ, ghi chú, chat |
| Sau đó, hoặc lịch bị hủy            | Chỉ còn quận, phường               |

Không bao giờ trả số điện thoại hay email.

## 3. Đổi trạng thái

`PUT /technician/jobs/:id/status` `{ to, reason? }`. Mọi lần chuyển đi qua `BookingTransitionService`, ghi lịch sử, audit và outbox trong một transaction.

- `ASSIGNED`: chỉ khi có lời mời `PENDING` còn hạn của chính mình. `PUT …/decline` `{ offerExpiresAt }` để từ chối.
- `EN_ROUTE`: trong 3 giờ trước giờ hẹn.
- `ARRIVED`: thợ bấm lúc nào cũng được khi đang đi, không cần GPS; ở gần địa chỉ thì server tự chuyển. Lần bấm tay gắn cờ `manualArrival`: admin phải duyệt thì thợ mới báo khách vắng được.
- `IN_PROGRESS`: bắt đầu ngay khi đến, mọi loại dịch vụ.
- Trả việc về `PENDING_DISPATCH` phải có lý do, tính vào tỷ lệ bỏ việc.

### Khi mất mạng

`EN_ROUTE`, `ARRIVED`, `IN_PROGRESS` bấm được khi mất sóng. App giữ một thao tác chờ cho mỗi việc, gửi lại mỗi 15 giây và khi vào lại khu vực thợ, qua `PUT …/progress` `{ to, expectedScheduledStart }` với cùng `Idempotency-Key`. Server so giờ hẹn để phát hiện khách đã đổi lịch, rồi kiểm lại mọi điều kiện. Nhận việc, thu tiền vẫn cần mạng.

## 4. Tại nhà khách

- **Giá cố định:** thợ không báo giá thêm cho vệ sinh và sửa chữa, đến nơi là làm.
- **Khách vắng:** nút chỉ hiện khi đã `ARRIVED` ít nhất 15 phút và thợ đã nhắn khách trong chat. Thợ tự bấm đã đến thì phải chờ admin duyệt (`PUT /admin/bookings/:id/manual-arrivals/:historyId/approval`, web admin chưa có màn). Hủy kèm phí hủy muộn.
- **Kiểm định đồ cũ:** nộp phiếu kiểm định, máy không đạt thì được báo giá sửa một lần, xem [resale.md](resale.md) mục 6.2.
- **Khách trả trước:** thẻ Thu tiền hiện từ lúc nhận việc, ghi "Khách đã trả trước qua app, không thu tiền mặt" (`GET /payments/bookings/:id/collection` trả `PAID`). Báo xong là lịch hoàn tất.

## 5. Ảnh và báo xong

1. `POST …/report/photos` `{ phase: "before" | "after" }` trả `objectKey`, `uploadUrl`, hạn 5 phút.
2. `PUT uploadUrl`, trường `photo`. JPEG, PNG, WebP; tối đa 5 MiB và 24 megapixel. Server giải mã ảnh trước khi lưu. Mỗi khóa chỉ ghi được một lần.
3. `POST …/report` `{ beforePhotoKey, afterPhotoKey, checkedItems, note? }` chuyển sang `WORK_DONE`.

- Chỉ chụp bằng camera trong app, không chọn từ thư viện.
- `checkedItems` phải đủ `scope`, `result`, `cleanup`, nếu không trả `TECHNICIAN_CHECKLIST_INCOMPLETE`.
- Server kiểm đúng thợ, đúng việc, đúng giai đoạn và đúng phiên bản lịch. Mỗi lịch một báo cáo; gửi lặp trả `TECHNICIAN_REPORT_ALREADY_EXISTS`.

## 6. Thu nhập

`GET /payments/earnings/me` đọc sổ của chính thợ. Màn Thu nhập xem theo ngày, tuần (từ thứ Hai) hoặc tháng, giờ Việt Nam.

- Tổng gồm cả khoản chờ và đang giữ; không tính tiền nạp và chi trả.
- Hoa hồng bằng giá dịch vụ trừ phần thợ hưởng.
- Đơn tiền mặt hiện ba số cộng lại khớp nhau: **khách đưa** = **thợ giữ** + **nộp lại HomeCare**. Phần nộp lại là hoa hồng cộng phí dịch vụ, trừ mã giảm giá HomeCare chịu. Số dư âm hiện là "Bạn đang nợ HomeCare".
- Lối vào ở Tổng quan và Hồ sơ: **Thu nhập và công nợ** (tiền làm việc, HomeCare chi trả hằng tuần) và **Ví** (hoa hồng giới thiệu, tự rút).
- Cảnh báo từ 80% hạn mức nợ. Nạp tiền: [technician-top-up.md](technician-top-up.md). Khách chưa trả: [customer-debts.md](customer-debts.md).

## 7. Danh sách thợ cho khách đặt lịch

- `GET /technician-availability?serviceId&area&scheduledStart`: số thợ còn rảnh trong khung giờ. Chỉ là phép đọc, không giữ chỗ, không lộ tên thợ.
- `GET /technicians`: chỉ `ADMIN`.
- Thợ đủ điều kiện khi tài khoản hoạt động, không bị tạm ngưng, đúng kỹ năng, đúng khu vực và không có lịch giao giờ.

## 8. Kiểm thử

`technician.e2e`, `technician-availability.e2e`, `main-flow.e2e` (đặt lịch tới giải ngân), unit của `technician` và `mobile/src/features/technician`.
