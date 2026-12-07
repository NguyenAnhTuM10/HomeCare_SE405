# Spec: Thông báo in-app, push (Expo) và email (HC-44)

- Module: notifications · Người phụ trách: Gói 3 · Trạng thái: **Nháp**
- Liên quan: HC-44 (đợt 1, kết thúc 06/12/2026), chặn HC-93; làm sau [HC-24](realtime.md); nền cho HC-48, HC-97; [ADR-0006](../adr/0006-transactional-outbox.md)
- Code: `backend/src/modules/notifications` (chia layer theo [module-layout](../architecture/module-layout.md): `controller/ dto/ service/ domain/ repository/ mapper/ listener/ processor/`), `packages/shared/src/notifications.ts`, `backend/prisma/schema/notifications.prisma`

> Các đề xuất ở mục 9 đã được người làm gói 3 chốt để code (04/12/2026), **chưa được Lead và gói 4 xác nhận**.

## 1. Mục tiêu

Khi có việc xảy ra, server báo cho đúng người, và các gói khác không phải tự gửi:

- **In-app:** lưu thông báo cho màn Chuông và đẩy realtime tới app đang mở.
- **Push:** gửi tới điện thoại qua Expo.
- **Email.**

**Xong khi:** đăng ký tài khoản thì socket của người đó nhận `notification.created`; push và email tới được người nhận; tắt một tùy chọn thì loại đó không còn push.

## 2. Phạm vi

Chia hai PR. PR 2 được phép lùi sang đầu đợt 2 (trước HC-93); khi đó HC-44 chưa Done.

| PR   | Nội dung                                                                                                                                  |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| PR 1 | Hợp đồng ở `shared`, schema + migration, `NotificationsService.send()`, REST API, listener outbox, dispatcher trong worker, kênh realtime |
| PR 2 | Gửi push qua Expo, gửi email, `MailService`, hai hàm `getContact` và `activeSessionIds` ở `identity`                                      |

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

- Chạy trong `worker`, quét theo `OUTBOX_POLL_MS`.
- Nhận tối đa 50 delivery tới hạn bằng một câu `UPDATE ... FOR UPDATE SKIP LOCKED`, đặt hạn giữ chỗ 60 giây, rồi mới gửi (không giữ transaction khi gọi ra ngoài).
- Lỗi: thử lại với khoảng cách tăng dần, quá 5 lần thì `FAILED`.
- Giao ít nhất một lần: worker chết giữa lúc gửi và lúc đánh dấu thì có thể gửi lại.
- Không phụ thuộc hàng đợi BullMQ của HC-86.

### Gửi push và email (PR 2)

- **Push:** gọi Expo Push API bằng `fetch`, không thêm SDK. Test dùng provider giả, không gọi Expo thật.
- **Email:** dùng `nodemailer`; dev gửi vào Mailpit. Thêm `SMTP_URL`, `MAIL_FROM` vào `env.schema.ts`, `.env.example` và compose, **có giá trị mặc định** để CI không hỏng.
- `MailService` được export để HC-22 (quên mật khẩu) dùng.
- Người nhận email và phiên còn hiệu lực lấy qua `getContact(userId)`, `activeSessionIds(userId)` do `identity` export.
- Dispatcher gửi thêm kênh `PUSH` và `EMAIL`; `send()` chỉ tạo delivery cho kênh theo bảng ở mục 4.2 và tùy chọn của người nhận.

## 4. API (hợp đồng)

### 4.1 Hàm cho module khác

```ts
NotificationsService.send(userId, template, data, options?: { dedupeKey?: string; tx?: DbClient })
```

- `template` và kiểu của `data` nằm trong `packages/shared/src/notifications.ts`.
- Có `tx` thì ghi trong transaction của người gọi.
- Trùng `dedupeKey` thì bỏ qua, ghi kiểu `ON CONFLICT DO NOTHING`. Không bắt lỗi unique: Postgres sẽ hủy cả transaction của người gọi.

### 4.2 Danh sách thông báo

| Template                 | Khi nào                                                            | Người nhận    | Kênh          | Tắt được              |
| ------------------------ | ------------------------------------------------------------------ | ------------- | ------------- | --------------------- |
| `account.welcome`        | `identity.user_registered`                                         | Người đăng ký | In-app, email | Không                 |
| `booking.status_changed` | `to` = `ASSIGNED`, `EN_ROUTE`, `ARRIVED`, `WORK_DONE`, `CANCELLED` | Khách         | In-app, push  | Không                 |
| `booking.status_changed` | `to` = `ASSIGNED`, `CANCELLED`                                     | KTV           | In-app, push  | Không                 |
| `booking.visit_reminder` | Chưa có nơi phát                                                   | Khách         | In-app, push  | Có (`visitReminder`)  |
| `booking.quote_proposed` | Chưa có nơi phát                                                   | Khách         | In-app, push  | Có (`quote`)          |
| `device.maintenance_due` | Chưa có nơi phát                                                   | Khách         | In-app, push  | Có (`maintenanceDue`) |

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

## 5. Dữ liệu

`prisma/schema/notifications.prisma` (model `Notification` chuyển từ `technician.prisma` sang, không đổi bảng):

| Model                    | Field chính                                                                      |
| ------------------------ | -------------------------------------------------------------------------------- |
| `Notification`           | thêm `dedupeKey` (unique, nullable)                                              |
| `NotificationDelivery`   | `notificationId`, `channel`, `status`, `attempts`, `nextAttemptAt`, `lastError`  |
| `PushToken`              | `sessionId` (khóa chính), `userId`, `token` (unique)                             |
| `NotificationPreference` | `userId` (khóa chính), `visitReminder`, `quote`, `maintenanceDue` (mặc định bật) |

Migration `20261207100000_notifications` (đặt sau các migration của HC-18 và HC-45) chỉ thêm cột và bảng, tương thích ngược. `PushToken` và `NotificationPreference` không có khóa ngoại sang `users` để không sửa schema của `identity`.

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

| Event                      | Payload                                                                                                                                         | Khóa chống trùng       |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `identity.user_registered` | `userId`, `email`, `fullName`                                                                                                                   | `eventId` + người nhận |
| `booking.status_changed`   | `bookingStatusChangedSchema` (HC-18): `bookingId`, `from`, `to`, `actorId`, `actorRole`, `version`, `technicianId`, `customerId`, `reasonCode?` | `eventId` + người nhận |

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
- **PR 2:** lọc kênh theo tùy chọn (tắt thì không tạo delivery push); phiên đã đăng xuất không nhận push (provider giả).

Chạy e2e: các test tự gọi `tick()` của relay và dispatcher, không chờ timer.

## 9. Câu hỏi mở

| #   | Câu hỏi                                                          | Đang làm theo                                  | Ai xác nhận  |
| --- | ---------------------------------------------------------------- | ---------------------------------------------- | ------------ |
| 1   | ~~Payload `booking.status_changed`?~~ Đã có từ HC-18 (#36)       | Mục 7                                          | Lead (HC-18) |
| 2   | `identity` export `getContact`, `activeSessionIds`?              | Gói 3 viết trong PR 2, gói 4 review            | Khôi         |
| 3   | Ai lưu 3 tùy chọn thông báo?                                     | `notifications`; HC-21 không làm               | Khôi         |
| 4   | Tắt tùy chọn thì chặn kênh nào? (HC-93 ghi "không nhận loại đó") | Chặn push và email, vẫn lưu in-app             | Lead         |
| 5   | Trạng thái nào báo cho ai?                                       | Mục 4.2                                        | Lead         |
| 6   | DoD transaction/audit/outbox có áp dụng cho đánh dấu đã đọc?     | Không áp dụng                                  | Lead         |
| 7   | HC-44 chỉ cần hai nguồn sự kiện?                                 | Đúng, phần còn lại thêm khi có nơi phát        | Lead         |
| 8   | Lấy mã đơn cho nội dung ở đâu? (payload không có `code`)         | Bỏ mã đơn khỏi nội dung, dùng `data.bookingId` | Lead, gói A  |
| 9   | Có báo cho chính người thao tác? (thợ tự nhận đơn, khách tự hủy) | Vẫn báo                                        | Lead         |
| 10  | Thợ bỏ việc (`ASSIGNED → PENDING_DISPATCH`): có báo khách?       | Không báo                                      | Lead         |

Việc cho HC-93: Expo Go không hỗ trợ push từ SDK 53, phải dùng development build; Android cần cấu hình FCM.
