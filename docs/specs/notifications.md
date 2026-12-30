# Spec: Thông báo in-app, push (Expo) và email (HC-44)

- Module: notifications · Trạng thái: đang chạy
- Liên quan: HC-44 (đợt 1, kết thúc 06/12/2026), chặn HC-93 (app: [mobile-notifications.md](mobile-notifications.md)); làm sau [HC-24](realtime.md); nền cho HC-48, HC-97 ([technician-offer-push.md](technician-offer-push.md)); [ADR-0006](../adr/0006-transactional-outbox.md)
- Code: `backend/src/modules/notifications` (chia layer theo [module-layout](../architecture/module-layout.md): `controller/ dto/ service/ domain/ repository/ mapper/ listener/ processor/`), `packages/shared/src/notifications.ts`, `backend/prisma/schema/notifications.prisma`

## 1. Mục tiêu

Khi có việc xảy ra, server báo cho đúng người, và các gói khác không phải tự gửi:

- **In-app:** lưu thông báo cho màn Chuông và đẩy realtime tới app đang mở.
- **Push:** gửi tới điện thoại qua Expo.
- **Email.**

**Xong khi:** đăng ký tài khoản thì socket của người đó nhận `notification.created`; push và email tới được người nhận; tắt một tùy chọn thì loại đó không còn push.

## 2. Phạm vi

Chia hai PR. PR 2 được phép lùi sang đầu đợt 2 (trước HC-93); khi đó HC-44 chưa Done.

| PR   | Nội dung                                                                                                                                      |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| PR 1 | Hợp đồng ở `shared`, schema + migration, `NotificationsService.send()`, REST API, listener outbox, dispatcher trong worker, kênh realtime     |
| PR 2 | Gửi push qua Expo, gửi email, `MailService` (ở `infra/mail`), hai hàm `getContact` và `activeSessionIds` ở `identity`, lọc kênh theo tùy chọn |

- Nguồn sự kiện trong HC-44: `identity.user_registered` và `booking.status_changed`. Sự kiện của dispatch, thanh toán, hoàn tiền thêm listener khi module phát ra đã có.
- Ngoài phạm vi: màn app (HC-93); push có nút Nhận/Từ chối (HC-97); nhắc lịch hẹn giờ (cần HC-86); đẩy `booking.status_changed` vào phòng `booking`; kiểm tra Expo push receipts; dọn thông báo cũ.

## 3. Luồng

```mermaid
sequenceDiagram
  participant M as Module phát sự kiện
  participant DB as Postgres
  participant W as Worker
  participant R as Redis
  participant A as API (Socket.IO)
  participant C as Client
  M->>DB: đổi trạng thái + outbox (1 transaction)
  W->>DB: OutboxRelay đọc event
  W->>DB: listener gọi send(): Notification + NotificationDelivery
  W->>DB: dispatcher nhận delivery tới hạn
  W->>R: publish vào user:{userId}
  R-->>A: chuyển tiếp
  A-->>C: notification.created
```

Quy tắc kỹ thuật bắt buộc:

- Handler outbox khai báo `{ suppressErrors: false }`. Mặc định `@OnEvent` nuốt lỗi, khi đó relay đánh dấu đã gửi dù handler hỏng.
- Handler chỉ ghi database. `OutboxRelay` chạy cả batch trong một transaction (Prisma mặc định hết hạn sau 5 giây), nên việc gửi ra ngoài thuộc dispatcher.
- Relay truyền thêm `{ eventId }` cho handler để tạo khóa chống trùng (sửa ở shared kernel, cần 2 reviewer).

### Dispatcher

- Chạy trong `worker`, quét theo `OUTBOX_POLL_MS`. Mỗi kênh (`REALTIME`, `PUSH`, `EMAIL`) quét riêng, nên SMTP chậm chỉ làm chậm email, không giữ thông báo in-app.
- Mỗi lần nhận tối đa 50 delivery `REALTIME`, 50 `PUSH` hoặc 5 `EMAIL` tới hạn bằng một câu `UPDATE ... FOR UPDATE SKIP LOCKED`, đặt hạn giữ chỗ 60 giây, rồi mới gửi (không giữ transaction khi gọi ra ngoài). Nhận đủ lô thì nhận tiếp ngay, không chờ lần quét sau.
- Số lượng nhận mỗi lần bằng số lượt gửi chạy được cùng lúc: email là 5, bằng số kết nối của `MailService` (`MAIL_MAX_CONNECTIONS`). Nhận nhiều hơn thì phần dư xếp hàng trong nodemailer trong khi hạn giữ chỗ vẫn chạy; hết hạn thì worker khác nhận lại và gửi trùng.
- Mỗi lần nhận tăng `attempts` thêm 1 và dispatcher giữ số đó. Kết quả (`SENT`, `SKIPPED`, hẹn gửi lại, `FAILED`) chỉ được ghi khi `attempts` trong database vẫn là số đó. Lượt gửi cũ về muộn, sau khi worker khác đã nhận lại, bị bỏ và ghi log, không ghi đè kết quả của lượt mới.
- Lỗi: thử lại với khoảng cách tăng dần, quá 5 lần thì `FAILED`. `REALTIME` chờ 2, 4, 8, 16 giây; `PUSH` và `EMAIL` chờ 30 giây, 1, 2, 4 phút (Expo hoặc SMTP thường hỏng vài phút).
- Giao ít nhất một lần: worker chết giữa lúc gửi và lúc đánh dấu thì có thể gửi lại.
- Không phụ thuộc hàng đợi BullMQ của HC-86.

### Gửi push và email (PR 2)

- **Chọn kênh khi tạo:** `send()` tạo delivery cho kênh theo bảng ở mục 4.2 và tùy chọn của người nhận (`domain/notification.channels.ts`). Mọi thông báo luôn có `REALTIME` (danh sách in-app); loại bị tắt chỉ còn `REALTIME`. Tùy chọn chỉ được đọc khi template có cờ tương ứng, trong cùng transaction với `send()`.
- **Gửi:** dispatcher nhận delivery như PR 1, rồi `NotificationSender` gửi theo kênh. Gửi được trả `SENT`; không có nơi nhận trả `SKIPPED` kèm lý do trong `lastError`; ném lỗi thì dispatcher thử lại như PR 1 (tối đa 5 lần).
- **Push:** gọi Expo Push API (`https://exp.host/--/api/v2/push/send`) bằng `fetch`, không thêm SDK, hết giờ sau 10 giây. Test dùng provider giả, không gọi Expo thật.
  - Gửi tới token của các phiên còn hiệu lực (`activeSessionIds`). Token của phiên đã đăng xuất, bị thu hồi hoặc hết hạn bị xóa luôn, vì phiên đó không quay lại được.
  - Không có thiết bị nào: `SKIPPED`.
  - Ticket `DeviceNotRegistered`: xóa token đó.
  - Có ít nhất một thiết bị nhận: `SENT`, không thử lại (thử lại sẽ gửi hai lần cho thiết bị đã nhận).
  - Không thiết bị nào nhận và có lỗi khác (`MessageRateExceeded`...), hoặc Expo trả HTTP lỗi: thử lại.
  - Lỗi ghi vào log và `lastError` chỉ có mã lỗi hoặc mã HTTP, không có token.
- **Email:** `nodemailer`, dev gửi vào Mailpit. `SMTP_URL`, `MAIL_FROM` có giá trị mặc định trỏ vào Mailpit nên máy dev và CI không cần cấu hình. Tiêu đề email là `title`, nội dung là `body` (chỉ văn bản). Tài khoản không có email (KTV đăng nhập bằng mã): `SKIPPED`. SMTP hết giờ sau 10 giây khi kết nối, 10 giây chờ lời chào, 20 giây không phản hồi (mặc định của nodemailer là 2 đến 10 phút). Lỗi SMTP chỉ giữ mã lỗi và mã trạng thái, vì câu trả lời của server thường chứa địa chỉ người nhận.
- **`MailService`** nằm ở `backend/src/infra/mail` (shared kernel), import bằng `MailModule`. Lý do ở câu 11 mục 9. HC-22 gửi email đặt lại mật khẩu thẳng qua đây.
- **`identity`** export `UserDirectoryModule` (dùng được trong worker, không có controller và JWT) với `UserDirectoryService`:
  - `getContact(userId)`: `{ email, fullName }`, `email` có thể `null`; `null` khi không có user.
  - `activeSessionIds(userId)`: id các phiên chưa bị thu hồi và chưa hết hạn.
- Compose: biến mới ở `.env.example` và `docker-compose.stack.yml`; Mailpit chạy cả ở profile `stack` để bản demo có nơi nhận email.

## 4. API (hợp đồng)

### 4.1 Hàm cho module khác

```ts
NotificationsService.send(userId, template, data, options?: { dedupeKey?: string; tx?: DbClient })
```

- `template` và kiểu của `data` nằm trong `packages/shared/src/notifications.ts`.
- Có `tx` thì ghi trong transaction của người gọi.
- Trùng `dedupeKey` thì bỏ qua, ghi kiểu `ON CONFLICT DO NOTHING`. Không bắt lỗi unique: Postgres sẽ hủy cả transaction của người gọi.

### 4.2 Danh sách thông báo

| Template                  | Khi nào                                                            | Người nhận          | Kênh                            | Tắt được              |
| ------------------------- | ------------------------------------------------------------------ | ------------------- | ------------------------------- | --------------------- |
| `account.welcome`         | `identity.user_registered`                                         | Người đăng ký       | In-app, email                   | Không                 |
| `booking.status_changed`  | `to` = `ASSIGNED`, `EN_ROUTE`, `ARRIVED`, `WORK_DONE`, `CANCELLED` | Khách               | In-app, push                    | Không                 |
| `booking.status_changed`  | `to` = `ASSIGNED`, `CANCELLED`                                     | KTV                 | In-app, push                    | Không                 |
| `booking.visit_reminder`  | Chưa có nơi phát                                                   | Khách               | In-app, push                    | Có (`visitReminder`)  |
| `payment.cash_collected`  | KTV ghi nhận đã thu tiền mặt (HC-105)                              | Khách chính chủ     | In-app, push                    | Không                 |
| `booking.quote_proposed`  | Báo giá sửa chữa (HC-102)                                          | Khách               | In-app, push                    | Có (`quote`)          |
| `device.maintenance_due`  | Chưa có nơi phát                                                   | Khách               | In-app, push                    | Có (`maintenanceDue`) |
| `dispatch.offer_created`  | `dispatch.offer_created` (HC-56, HC-97)                            | KTV được mời        | In-app, push (nút Nhận/Từ chối) | Không                 |
| `community.new_post`      | `community.post_published`                                         | Người theo dõi      | In-app                          | Không                 |
| `community.friend_post`   | `community.post_published`                                         | Bạn bè              | In-app, push                    | Không                 |
| `social.followed`         | Có người theo dõi mới (mỗi cặp một lần)                            | Người được theo dõi | In-app                          | Không                 |
| `social.message_request`  | Tin đầu của lời mời nhắn tin                                       | Người nhận lời mời  | In-app, push                    | Không                 |
| `social.request_accepted` | Lời mời được chấp nhận                                             | Người gửi lời mời   | In-app, push                    | Không                 |

Ba tùy chọn trong Hồ sơ:

| Cờ               | Nhãn trên app                           |
| ---------------- | --------------------------------------- |
| `visitReminder`  | "Nhắc lịch trước khi kỹ thuật viên đến" |
| `quote`          | "Báo giá sau khi kiểm tra"              |
| `maintenanceDue` | "Cảnh báo đến hạn bảo trì vật dụng"     |

Tắt một tùy chọn: chặn push và email của loại đó, thông báo vẫn nằm trong danh sách in-app.

PR 1 chỉ tạo delivery cho kênh đã gửi được (realtime), để PR 2 không gửi dồn thông báo cũ.

### 4.3 REST (`/api/v1`, mọi vai trò, chỉ dữ liệu của người gọi)

| Method | Path                          | Request (zod `.strict()`) | Response                 | Lỗi (`code`)        |
| ------ | ----------------------------- | ------------------------- | ------------------------ | ------------------- |
| GET    | `/notifications`              | `page`, `pageSize`        | `Page<NotificationView>` | `UNAUTHENTICATED`   |
| GET    | `/notifications/unread-count` | –                         | `{ count }`              | `UNAUTHENTICATED`   |
| POST   | `/notifications/:id/read`     | –                         | 204                      | `NOT_FOUND`         |
| POST   | `/notifications/read-all`     | –                         | 204                      | `UNAUTHENTICATED`   |
| GET    | `/notifications/preferences`  | –                         | 3 cờ boolean             | `UNAUTHENTICATED`   |
| PUT    | `/notifications/preferences`  | đủ 3 cờ                   | 3 cờ boolean             | `VALIDATION_FAILED` |
| PUT    | `/notifications/push-token`   | `token`                   | 204                      | `VALIDATION_FAILED` |
| DELETE | `/notifications/push-token`   | –                         | 204                      | `UNAUTHENTICATED`   |

`push-token` gắn với phiên đăng nhập hiện tại (`sid` trong access token), client không gửi `userId` hay `sessionId`.

### 4.4 Realtime

Sự kiện `notification.created` tới phòng `user:{userId}`, payload là `NotificationView`. Client mất kết nối thì không được gửi bù, phải tải lại qua REST.

### 4.5 Push (cho HC-93)

Mỗi push có `title`, `body` giống thông báo in-app, `sound: 'default'`, `priority: 'high'`. `data` là `data` của thông báo cộng thêm `notificationId` và `type`, ví dụ `{ bookingId, status, audience, notificationId, type: 'booking.status_changed' }`. App dùng `type` và `bookingId` để mở đúng màn, dùng `notificationId` để đánh dấu đã đọc.

Push lời mời nhận việc (HC-97, [technician-offer-push.md](technician-offer-push.md)) có thêm `categoryId: 'job_offer'` (hai nút Nhận/Từ chối), `channelId: 'job-offers'` và `expiration` = `expiresAt` tính bằng giây Unix; `data` = `{ bookingId, offerId, expiresAt, notificationId, type }`. Đã quá `expiresAt` thì sender không gửi, delivery `SKIPPED` với lý do "Offer expired". Các loại khác không có ba field này (`pushOptionsFor` trong `domain/notification.channels.ts`).

## 5. Dữ liệu

`prisma/schema/notifications.prisma` (model `Notification` chuyển từ `technician.prisma` sang, không đổi bảng):

| Model                    | Field chính                                                                      |
| ------------------------ | -------------------------------------------------------------------------------- |
| `Notification`           | thêm `dedupeKey` (unique, nullable)                                              |
| `NotificationDelivery`   | `notificationId`, `channel`, `status`, `attempts`, `nextAttemptAt`, `lastError`  |
| `PushToken`              | `sessionId` (khóa chính), `userId`, `token` (unique)                             |
| `NotificationPreference` | `userId` (khóa chính), `visitReminder`, `quote`, `maintenanceDue` (mặc định bật) |

Migration `20261207100000_notifications` (đặt sau các migration của HC-18 và HC-45) chỉ thêm cột và bảng, tương thích ngược. `PushToken` và `NotificationPreference` không có khóa ngoại sang `users` để không sửa schema của `identity`.

PR 2: migration `20261208100000_notification_delivery_skipped` thêm giá trị `SKIPPED` vào enum `DeliveryStatus` (chỉ mở rộng, tương thích ngược).

## 6. Quy tắc nghiệp vụ & chống bypass

- `userId` và `sessionId` chỉ lấy từ access token.
- Thông báo của người khác trả `NOT_FOUND`, để không dò được ID.
- Đánh dấu đã đọc nhiều lần không đổi `readAt` ban đầu.
- Cùng một push token đăng ký ở phiên mới thì bản ghi ở phiên cũ bị xóa.
- Không ghi push token vào log.
- (PR 2) Phiên đã đăng xuất hoặc bị thu hồi không nhận push.
- (PR 2) Token Expo trả `DeviceNotRegistered` thì xóa.
- (PR 2) Email đặt lại mật khẩu của HC-22 gửi thẳng qua `MailService`, không lưu vào bảng `notifications` (tránh lưu token đặt lại).

## 7. Event

Không phát event mới. Tiêu thụ:

| Event                      | Payload                                                                                                                                         | Khóa chống trùng                    |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `identity.user_registered` | `userId`, `email`, `fullName`                                                                                                                   | `eventId` + người nhận              |
| `booking.status_changed`   | `bookingStatusChangedSchema` (HC-18): `bookingId`, `from`, `to`, `actorId`, `actorRole`, `version`, `technicianId`, `customerId`, `reasonCode?` | `eventId` + người nhận              |
| `payment.cash_collected`   | `paymentCashCollectedSchema` (HC-105): gửi cho `customerId`, lưu `bookingId` và `amount` vào `data`                                             | `${eventId}:${customerId}`          |
| `dispatch.offer_created`   | `dispatchOfferCreatedSchema` (HC-56): `bookingId`, `version`, `offerId`, `technicianId`, `expiresAt` (`version` không lưu vào `data`)           | `eventId` + người nhận              |
| `social.followed`          | `socialFollowedSchema`: lưu `publicId` và `name` vào `data`                                                                                     | cặp người theo dõi và được theo dõi |
| `social.message_request`   | `socialMessageRequestSchema`: lưu `threadId` và `name` vào `data`                                                                               | `eventId` + người nhận              |
| `social.request_accepted`  | `socialRequestAcceptedSchema`: lưu `threadId` và `name` vào `data`                                                                              | `eventId` + người nhận              |

Module `community` tự tiêu thụ `community.post_published` (`postId`, `authorId`) rồi gọi `send` qua job `community.post-fanout`. Khóa chống trùng là `post:<postId>:<userId>`, không phụ thuộc mẫu tin, nên chạy lại không gửi trùng. Tin có `data` là `postId`, `name`, `excerpt` (80 ký tự đầu, đã che số điện thoại), `isVideo`; bấm vào mở bài viết. Một tác giả báo cho cùng một người tối đa 3 bài trong 24 giờ, đếm theo thông báo đã gửi.

`booking.status_changed` do `BookingTransitionService` (HC-18) phát, schema `.strict()` ở `packages/shared/src/booking.ts`; listener dùng đúng kiểu `BookingStatusChanged`.

- Payload **không có mã đơn** và `notifications` không được đọc bảng của `booking`, nên nội dung thông báo không ghi mã đơn. `data.bookingId` để app mở đúng đơn. Ba template của booking (`status_changed`, `visit_reminder`, `quote_proposed`) đều chỉ mang `bookingId`.
- Bỏ người thợ khi `technicianId` là `null` (đơn chưa có thợ, hoặc thợ vừa bỏ việc: `ASSIGNED → PENDING_DISPATCH` gỡ `technicianId`).
- Chưa dùng `version`: chống trùng chỉ theo `eventId`, nên sự kiện cũ đến muộn (outbox thử lại) vẫn tạo thông báo của trạng thái cũ. Muốn bỏ thì phải lưu version cuối theo từng booking; để sau PR 1.

Phát từ `worker` dùng `@socket.io/redis-emitter` (`RealtimeEmitter` trong module `realtime`), trả lời câu hỏi mở 6 của [realtime.md](realtime.md).

## 8. Kiểm thử

- **Unit:** nội dung và người nhận theo template; listener (đúng người, đúng khóa chống trùng); dispatcher (gửi được, lỗi thì hẹn lại, quá 5 lần thì `FAILED`); emitter báo lỗi khi Redis lỗi.
- **E2E** (`backend/test/notifications.e2e-spec.ts`):
  - 401 khi không có token.
  - Đăng ký → worker xử lý → socket nhận `notification.created`, danh sách có thông báo chào mừng.
  - Đọc thông báo của người khác trả 404 (IDOR).
  - Body thừa field trả 400.
  - Gửi hai lần cùng `dedupeKey` chỉ ra một thông báo, kể cả trong transaction của người gọi.
  - Handler lỗi thì event outbox chưa được đánh dấu đã gửi.
  - `booking.status_changed` tới đúng khách và KTV; trạng thái không cần báo thì không tạo gì.
  - Push token: đăng ký lại ở phiên khác, xóa theo phiên.
- **PR 2** (Expo và SMTP đều là bản giả trong test):
  - Unit: chọn kênh theo template và tùy chọn; `NotificationSender` (chỉ gửi tới phiên còn hiệu lực, xóa token của phiên đã kết thúc và token `DeviceNotRegistered`, thử lại khi không thiết bị nào nhận, lỗi không chứa token, email bỏ qua khi không có địa chỉ); dispatcher đánh dấu `SKIPPED`, nhận email đúng bằng số kết nối của pool, mỗi kênh quét riêng (email chậm không giữ `REALTIME`), bỏ kết quả của lượt đã bị nhận lại.
  - E2E: đăng ký thì có email chào mừng tới đúng địa chỉ; phiên đã đăng xuất không nhận push và token của nó bị xóa; không có thiết bị thì `SKIPPED`; tắt `quote` thì thông báo báo giá chỉ có `REALTIME`, bật lại thì có `PUSH`; delivery bị nhận lại khi hạn giữ chỗ hết thì kết quả của lượt cũ (lỗi hay thành công) không ghi đè lượt mới.
- **HC-105 (thu tiền mặt).** Sự kiện payment.cash_collected gửi tiêu đề “Đã ghi nhận tiền mặt” và nội dung “Kỹ thuật viên đã ghi nhận thu {T} đ tiền mặt. Nếu chưa đúng, hãy nhắn HomeCare trong mục Chat hỗ trợ.” T định dạng vi-VN. Push luôn bật và mở màn thanh toán của lịch. E2E kiểm mỗi sự kiện phát lại vẫn chỉ có một thông báo và một lượt push.
- **HC-97** (lời mời nhận việc): listener và template của `dispatch.offer_created`; `pushOptionsFor` (còn hạn, quá hạn, loại khác); sender thêm `categoryId`/`channelId`/`expiration` và bỏ push quá hạn; e2e: chỉ KTV được mời nhận push có nút, KTV khác nhận/từ chối bị 409, lời mời quá hạn thì push `SKIPPED`.

Chạy e2e: các test tự gọi `tick()` của relay và dispatcher, không chờ timer.

## 9. Câu hỏi mở

| #   | Câu hỏi                                                                     | Đang làm theo                                                                                                                                                                                                                                         | Ai xác nhận  |
| --- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| 1   | ~~Payload `booking.status_changed`?~~ Đã có từ HC-18 (#36)                  | Mục 7                                                                                                                                                                                                                                                 | Lead (HC-18) |
| 2   | `identity` export `getContact`, `activeSessionIds`?                         | Gói 3 viết trong PR 2, gói 4 review                                                                                                                                                                                                                   | Khôi         |
| 3   | Ai lưu 3 tùy chọn thông báo?                                                | `notifications`; HC-21 không làm                                                                                                                                                                                                                      | Khôi         |
| 4   | Tắt tùy chọn thì chặn kênh nào? (HC-93 ghi "không nhận loại đó")            | Chặn push và email, vẫn lưu in-app                                                                                                                                                                                                                    | Lead         |
| 5   | Trạng thái nào báo cho ai?                                                  | Mục 4.2                                                                                                                                                                                                                                               | Lead         |
| 6   | DoD transaction/audit/outbox có áp dụng cho đánh dấu đã đọc?                | Không áp dụng                                                                                                                                                                                                                                         | Lead         |
| 7   | HC-44 chỉ cần hai nguồn sự kiện?                                            | Đúng, phần còn lại thêm khi có nơi phát                                                                                                                                                                                                               | Lead         |
| 8   | Lấy mã đơn cho nội dung ở đâu? (payload không có `code`)                    | Bỏ mã đơn khỏi nội dung, dùng `data.bookingId`                                                                                                                                                                                                        | Lead, gói A  |
| 9   | Có báo cho chính người thao tác? (thợ tự nhận đơn, khách tự hủy)            | Vẫn báo                                                                                                                                                                                                                                               | Lead         |
| 10  | Thợ bỏ việc (`ASSIGNED → PENDING_DISPATCH`): có báo khách?                  | Không báo                                                                                                                                                                                                                                             | Lead         |
| 11  | `MailService` đặt ở đâu?                                                    | `infra/mail` (shared kernel), không đặt trong `notifications`: `notifications` đã import `identity`, nếu HC-22 của `identity` import lại `notifications` thì hai module import vòng. Chạm shared kernel nên PR cần 2 reviewer                         | Lead, Khôi   |
| 12  | Delivery không có nơi nhận (không thiết bị, không email) ghi trạng thái gì? | Thêm `SKIPPED` (migration mới), lý do ghi ở `lastError`; không dùng `SENT` để số liệu gửi thành công không sai                                                                                                                                        | Lead         |
| 13  | Lỗi từng ticket của Expo xử lý thế nào?                                     | Như mục 3 "Gửi push và email". Không kiểm tra receipts (ngoài phạm vi): lỗi xảy ra sau khi Expo nhận (ví dụ FCM chưa cấu hình) không được ghi nhận                                                                                                    | Lead         |
| 14  | Có kiểm tra định dạng push token (`ExponentPushToken[...]`) khi đăng ký?    | Chưa kiểm tra (PR 1 chỉ giới hạn độ dài). Nếu Expo từ chối cả request vì token sai, push của người đó thử lại 5 lần rồi `FAILED`. HC-93 lấy token bằng `getExpoPushTokenAsync` (dạng `ExponentPushToken[...]`); chưa thêm regex vào `pushTokenSchema` | Lead, HC-93  |
| 15  | Email chào mừng có cần HTML/logo?                                           | Chỉ văn bản (`title` làm tiêu đề, `body` làm nội dung). Làm mẫu HTML khi có thiết kế                                                                                                                                                                  | Lead         |
| 16  | Dùng Expo access token (enhanced push security)?                            | Worker staging dùng secret `EXPO_ACCESS_TOKEN` để gửi header `Authorization`. Môi trường dev có thể bỏ qua token.                                                                                                                                     | Lead         |
| 17  | Staging/production gửi email qua đâu?                                       | Mặc định `SMTP_URL` trỏ vào Mailpit; staging phải đặt SMTP thật trong secret của CD (HC-40). Không chặn lúc khởi động để CI và máy dev không cần cấu hình                                                                                             | Lead         |

Việc cho HC-93: Expo Go không hỗ trợ push từ SDK 53, phải dùng development build; Android cần cấu hình FCM. Đã làm ở [mobile-notifications.md](mobile-notifications.md) (cấu hình build ở mục 7).
