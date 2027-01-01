# Spec: Màn chat khách–thợ trên app (HC-94)

- Module: support (app) · Trạng thái: đang chạy
- Liên quan: HC-94; dựa trên [booking-chat.md](booking-chat.md) (HC-45, server) và [realtime-mobile.md](realtime-mobile.md) (HC-87, socket client). HC-58 (màn chat với trợ lý) dùng lại `components/chat`. Mở khóa luồng "Báo khách vắng mặt" trên app (HC-104, mục 6).
- Code: `mobile/src/features/chat`, `mobile/src/components/chat`, route `mobile/src/app/(app)/customer/chat/[bookingId].tsx` và `mobile/src/app/(app)/technician/chat/[bookingId].tsx`; `servedBy` trong `mobile/src/lib/realtime`

## 1. Mục tiêu

Khách và KTV được gán nhắn tin cho nhau trong app, mở từ chi tiết lịch hẹn / chi tiết công việc, không bao giờ thấy số điện thoại của nhau.

**Xong khi:** khách và thợ chat được với nhau trên 2 máy thật, mỗi người nối vào một replica khác nhau.

## 2. Phạm vi

**Trong phạm vi**

- Một màn chat dùng chung cho hai phía (vai trò lấy từ phiên đăng nhập): danh sách tin, tải tin cũ hơn, gửi tin, trạng thái "Đã gửi / Đã xem", nhận tin mới và đã đọc qua socket.
- Nút mở chat kèm số tin chưa đọc ở chi tiết lịch hẹn của khách và chi tiết công việc của KTV.
- Bản dev hiện tên replica đang giữ socket (`realtime.ready.servedBy`) để kiểm tra tiêu chí "Xong khi".

**Ngoài phạm vi**

- Thay đổi server, `packages/shared` hay hợp đồng API (HC-45 đã đủ).
- Push khi có tin mới (chưa có ticket), gửi ảnh, danh sách mọi cuộc chat.
- Nút chat ở màn theo dõi thợ (HC-49) và các màn khác.

Đường dẫn trong mô tả Jira (`mobile/app/(customer)/chat`, `mobile/app/(technician)/chat`) là cấu trúc trước HC-15; app hiện để route trong `mobile/src/app/(app)/<customer|technician>/`.

## 3. Luồng người dùng

1. Khách: Lịch của tôi → chi tiết lịch → **Nhắn tin với kỹ thuật viên**. KTV: Công việc → chi tiết → **Nhắn tin với khách hàng**. Nút gọi `GET /chats/:bookingId`: có chat thì hiện (kèm số tin chưa đọc, chữ **Xem tin nhắn** khi chỉ đọc), 404 hoặc lỗi thì ẩn. App không tự lặp lại luật trạng thái ở bảng 6.1 của booking-chat.md.
2. Mở màn: gọi song song `GET /chats/:bookingId` (chế độ) và `GET /chats/:bookingId/messages?limit=30`.
3. Kéo lên đầu danh sách: tải trang cũ hơn với `before` = `nextCursor`.
4. Gửi: `POST /chats/:bookingId/messages` với nội dung đã trim. Nút gửi khóa khi đang chờ (chặn cả bấm hai lần liên tiếp). Thành công thì xóa ô soạn nếu người dùng chưa gõ thêm.
5. Đang xem màn và còn tin của bên kia chưa đọc: `POST /chats/:bookingId/read` với id tin mới nhất.
6. Socket: `chat.message_created`, `chat.read`, lọc theo `bookingId`. Nối lại (`useRealtimeReconnect`) hoặc quay lại màn: tải lại trang đầu bằng REST.
7. Quay lại (nút trên màn, nút Back của Android) về thẳng màn chi tiết đã mở chat.

## 4. Hành vi theo tình huống

| Tình huống                                                                | App làm gì                                                                                                                     |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `mode = OPEN`                                                             | Hiện ô soạn tin                                                                                                                |
| `mode = READ_ONLY`, hoặc gửi bị `CHAT_READ_ONLY`                          | Thay ô soạn bằng dòng "Cuộc trò chuyện đã đóng, bạn chỉ xem lại được tin cũ."                                                  |
| `NOT_FOUND` khi mở hoặc khi gửi (chưa có KTV, đã đổi KTV, KTV quá 7 ngày) | "Không mở được cuộc trò chuyện" và lý do chung, không nói trường hợp nào                                                       |
| Mất mạng hoặc 5xx khi gửi                                                 | Giữ nội dung đang soạn, tải lại danh sách để người dùng thấy tin đã lưu hay chưa trước khi bấm gửi lại, rồi hiện thông báo lỗi |
| Lỗi khi tải lần đầu                                                       | Thông báo lỗi và nút **Thử lại**                                                                                               |
| Lỗi khi đã có tin (nối lại, tải tin cũ)                                   | Giữ danh sách, hiện thông báo lỗi                                                                                              |
| Tin của mình có `masked = true`                                           | Dòng nhỏ dưới bong bóng: số điện thoại hoặc liên kết đã được ẩn                                                                |
| Màn chat không ở trước (tab ẩn vẫn sống)                                  | Vẫn nhận tin qua socket nhưng không đánh dấu đã đọc                                                                            |

- Nội dung tin hiển thị dạng văn bản thuần (không tự nhận link, không markdown).
- Một tin có thể đến hai lần (response của POST và `chat.message_created`): gộp theo id, `readAt` đã có thì giữ. `chat.read` đánh dấu tin của bên kia đến mốc theo thứ tự `(createdAt, id)` như server; mốc chưa tải thì so id (UUIDv7). Logic nằm trong `chat-state.ts`.
- Màu theo phía như các màn hiện có: khách indigo, KTV sky. Giờ hiển thị theo giờ Việt Nam.
- Bàn phím: `KeyboardAvoidingView behavior="padding"` cho cả Android (app Expo SDK 58 là edge-to-edge, cửa sổ không tự co lại khi mở bàn phím). Ô nhập không bị khóa khi đang gửi để bàn phím Android không đóng.

## 5. Giao diện so với prototype

Prototype (`frontend/src/features`, `legacy/`) không có màn chat. Thẻ "Thao tác công việc" của thợ trong prototype hiện số điện thoại khách; trên app, nút **Nhắn tin với khách hàng** nằm đúng chỗ đó, vì nghiệp vụ không cho hiện số điện thoại (`luong-nghiep-vu.md` mục 5.4). Màn chat dùng màu, chữ, bo góc và icon lucide giống các màn app hiện có. Ảnh hai phía kèm trong PR.

## 6. Liên quan gói khác

- **Gói 2 (HC-104, báo khách vắng):** server chỉ cho báo khách vắng khi KTV đã nhắn khách qua chat **sau** lúc `ARRIVED` và chờ đủ 15 phút (`BOOKING_GUARD_FAILED`). Trước HC-94, nút "Báo khách vắng mặt" trên app luôn bị từ chối vì không có chỗ nhắn tin.
- **Sửa màn của gói khác (mỗi màn một dòng):** `features/technician/jobs/detail.tsx` (gói 2) và `features/customer/schedule/index.tsx` (gói 1) thêm `<ChatButton />`. Hai layout tab thêm route ẩn `chat/[bookingId]`.

## 7. Kiểm thử

- **Unit** (`mobile/src/features/chat/chat-state.spec.ts`): gộp và sắp xếp tin, bỏ trùng, giữ `readAt`; áp `chat.read` chỉ cho tin của bên kia đến mốc, mốc chưa tải thì so id; không đổi thì giữ nguyên mảng; chọn id để đánh dấu đã đọc. `realtime-client.spec.ts`: theo dõi `servedBy` từ `realtime.ready` đến khi ngắt.
- **Ca bị từ chối (IDOR, sai vai trò):** server quyết định, đã có e2e ở `backend/test/support-chat.e2e-spec.ts` (HC-45). App: nút ẩn khi 404, màn chat hiện "Không mở được cuộc trò chuyện".
- **Thủ công trên 2 máy thật** (tiêu chí "Xong khi"):
  1. `pnpm stack:up` (Nginx :8080, 3 replica API, worker), `pnpm db:seed`.
  2. Hai máy cùng Wi-Fi, chạy app với `EXPO_PUBLIC_API_URL=http://<IP LAN>:8080/api/v1`; đăng nhập khách `khang.nguyen@example.com` và `TECH-088`.
  3. KTV bật nhận việc; khách đặt lịch có địa chỉ ở Quận 7; KTV nhận offer.
  4. Hai bên mở chat; dòng "Realtime: …" (chỉ bản dev) phải khác nhau. Trùng thì tắt/bật mạng một máy đến khi khác.
  5. Gửi hai chiều, thấy "Đã xem"; số chưa đọc trên nút mở chat; tắt mạng một máy rồi bật lại; gửi số điện thoại / link Zalo để thấy bị ẩn; booking hủy thì chỉ đọc.
  6. Báo khách vắng: để hệ thống tự báo đến (tự bấm thì admin phải duyệt trước), nhắn khách, sau 15 phút bấm "Báo khách vắng mặt" thành công.

DoD về zod `.strict()`, `AppException`, transaction/audit/outbox không áp dụng: ticket không thêm hợp đồng và không đổi trạng thái nghiệp vụ.

## 8. Quyết định

| #   | Vấn đề                                                                     | Quyết định                                                                                                                            |
| --- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Jira ghi HC-94 dùng lại bong bóng chat của HC-58, nhưng HC-58 chưa có code | HC-94 tạo `components/chat` (`ChatBubble`, `ChatComposer`), HC-58 dùng lại                                                            |
| 2   | `clientMessageId` chống trùng khi gửi lại (câu 9 của booking-chat.md)      | Chưa thêm (cần đổi server). Nút gửi khóa khi chờ; lỗi mạng thì tải lại danh sách trước khi cho gửi lại. Còn rủi ro trùng nhỏ          |
| 3   | Người nhận biết có tin mới thế nào khi chưa có push                        | Số tin chưa đọc trên nút mở chat (cập nhật khi quay lại màn chi tiết và theo socket khi màn đang hiện)                                |
| 4   | Nút mở chat hiện khi nào                                                   | Theo `GET /chats/:bookingId` của server; màn chi tiết đổi `key` của nút theo trạng thái booking để tải lại sau mỗi lần đổi trạng thái |
