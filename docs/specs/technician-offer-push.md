# Spec: Push lời mời nhận việc có nút Nhận / Từ chối (HC-97)

- Module: notifications (server + app) · Người phụ trách: Gói 3 · Trạng thái: **Đã triển khai** (19/12/2026), chưa thử trên máy thật
- Liên quan: HC-97; dựa trên [notifications.md](notifications.md) (HC-44, server), [mobile-notifications.md](mobile-notifications.md) (HC-93, app); lời mời do dispatch tạo (HC-56, [dispatch.md](dispatch.md)); nhận/từ chối dùng lại API của [technician-jobs.md](technician-jobs.md)
- Code: `packages/shared/src/notifications.ts`, `backend/src/modules/notifications` (listener, `domain/notification.channels.ts`, `service/notification-sender.service.ts`), `mobile/src/lib/push` (`offer-action.ts`, `index.ts`), `mobile/index.js`

## 1. Mục tiêu

Khi dispatch mời một KTV nhận đơn, KTV nhận push "Có việc mới" có hai nút **Nhận** và **Từ chối**, bấm được ngay trên thanh thông báo hoặc màn hình khóa mà không cần mở app. Lời mời chỉ sống vài phút, nên bớt bước mở app giúp KTV kịp trả lời.

**Xong khi:** trên máy Android thật, app đã tắt hẳn, KTV bấm **Nhận** trên màn hình khóa thì đơn chuyển sang `ASSIGNED` cho KTV đó và máy hiện thông báo "Đã nhận việc".

## 2. Phạm vi

**Trong phạm vi**

- Server: thông báo mới `dispatch.offer_created` (in-app + push) cho KTV được mời; push mang `categoryId`, `channelId`, `expiration`; không gửi push của lời mời đã quá hạn.
- App: kênh Android `job-offers`, category `job_offer` với hai nút; xử lý nút khi app đang mở, chạy nền hoặc đã tắt (Android); gỡ push sau khi bấm và báo kết quả bằng một thông báo trên máy.
- Bấm vào thông báo lời mời (trong màn Chuông hoặc thông báo kết quả) mở chi tiết công việc.

**Ngoài phạm vi**

- iOS: category đã đăng ký nhưng chưa kiểm tra trên iPhone.
- Tự gỡ push khi lời mời đã được người khác nhận hoặc hết hạn (cần push im lặng hoặc socket; để sau). Bấm nút lúc đó thì nhận "Lời mời đã hết hạn".
- Endpoint mới hay đổi hợp đồng API của module technician.

## 3. Luồng

```mermaid
sequenceDiagram
  participant D as dispatch
  participant O as outbox (worker)
  participant N as notifications
  participant E as Expo Push
  participant P as Điện thoại KTV
  participant API
  D->>O: dispatch.offer_created { bookingId, offerId, technicianId, expiresAt }
  O->>N: NotificationsListener.onDispatchOfferCreated
  N->>N: send(technicianId, 'dispatch.offer_created') → notification + delivery REALTIME, PUSH
  N->>E: push { title, body, data, categoryId: 'job_offer', channelId: 'job-offers', expiration }
  E->>P: push có nút Nhận / Từ chối
  P->>P: bấm Nhận (task nền hoặc listener khi app mở)
  P->>P: gỡ push khỏi khay
  P->>API: PUT /technician/jobs/:id/status { to: 'ASSIGNED' } (Từ chối: PUT /technician/jobs/:id/decline { offerExpiresAt })
  API-->>P: 200 (từ chối: 204) / 409 / 403
  P->>P: thông báo kết quả trên máy (kênh job-offers)
```

### 3.1 Ai xử lý nút theo trạng thái app

Nút đặt `opensAppToForeground: false`: Android gửi broadcast cho expo-notifications, không cần mở khóa màn hình.

| Trạng thái app        | Listener (`onOfferAction`)       | Task nền `homecare-offer-action`    |
| --------------------- | -------------------------------- | ----------------------------------- |
| Đang mở (trước mặt)   | Xử lý                            | Không chạy                          |
| Chạy nền, process còn | Nhận được nhưng bỏ qua (Android) | Xử lý                               |
| Đã tắt hẳn            | Không có                         | Xử lý (JS headless, nạp `index.js`) |

- Listener chỉ xử lý khi `AppState.currentState === 'active'` trên Android, để không gọi API hai lần.
- Task được khai báo trong `mobile/src/lib/push/index.ts`, nạp từ `mobile/index.js` trước router, nên có cả khi Android chạy JS mà không dựng giao diện.
- Push mới đến cũng chạy task (không có `actionIdentifier`): task trả về ngay.
- Lần bấm nút không đi qua `getLastNotificationResponse()`: `onPushOpened` chỉ xử lý lần chạm thường (`DEFAULT_ACTION_IDENTIFIER`).

### 3.2 Kết quả sau khi bấm

Thông báo kết quả là thông báo trên máy (`scheduleNotificationAsync`, kênh `job-offers`), `data` = `{ type: 'dispatch.offer_created', bookingId }`: chạm vào thì mở chi tiết công việc.

| Kết quả    | Tiêu đề                 | Nội dung                                                        | Khi nào                                                             |
| ---------- | ----------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------- |
| `accepted` | Đã nhận việc            | Bạn đã nhận công việc mới. Chạm để xem chi tiết.                | Nhận, server trả 200                                                |
| `declined` | Đã từ chối việc         | Bạn đã từ chối lời mời nhận việc.                               | Từ chối, server trả 204                                             |
| `expired`  | Lời mời đã hết hạn      | Lời mời công việc đã hết hạn hoặc không còn khả dụng.           | Đồng hồ máy đã quá `expiresAt` (không gọi API), hoặc server trả 409 |
| `offline`  | Chưa nhận được việc     | Hãy bật nhận việc trong app rồi nhận lại. Chạm để mở công việc. | Server trả 403 (KTV chưa bật nhận việc)                             |
| `failed`   | Chưa xử lý được lời mời | Chạm để mở app và thử lại.                                      | Mất mạng, lỗi 5xx, mất phiên (401), lỗi khác                        |

## 4. API (hợp đồng)

Không có endpoint mới. App gọi lại hai endpoint mà màn chi tiết công việc đang dùng:

| Method | Path                                  | Vai trò    | Request (zod schema)                                 | Response | Lỗi (`code`)                                                                                        |
| ------ | ------------------------------------- | ---------- | ---------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------- |
| PUT    | `/technician/jobs/:bookingId/status`  | TECHNICIAN | `technicianJobTransitionSchema` `{ to: 'ASSIGNED' }` | 200      | 409 `BOOKING_INVALID_TRANSITION` / `BOOKING_VERSION_CONFLICT`; 403 `FORBIDDEN` (chưa bật nhận việc) |
| PUT    | `/technician/jobs/:bookingId/decline` | TECHNICIAN | `declineOfferSchema` `{ offerExpiresAt }`            | 204      | 409 `BOOKING_INVALID_TRANSITION`                                                                    |

Hợp đồng mới trong `packages/shared/src/notifications.ts`:

- `NotificationTemplate.DISPATCH_OFFER_CREATED = 'dispatch.offer_created'`, `NotificationData['dispatch.offer_created'] = { bookingId, offerId, expiresAt }`.
- `JOB_OFFER_CHANNEL_ID = 'job-offers'`, `JOB_OFFER_CATEGORY_ID = 'job_offer'`, `JobOfferAction = { ACCEPT: 'accept', DECLINE: 'decline' }`.
- `DispatchOfferCreated` (kiểu của `dispatchOfferCreatedSchema`, `packages/shared/src/booking.ts`).

## 5. Dữ liệu

Không có migration. Thông báo và delivery dùng bảng có sẵn của notifications (`Notification.type` là chuỗi).

## 6. Quy tắc nghiệp vụ & chống bypass

- Server quyết định: app chỉ gửi `bookingId` (và `offerExpiresAt` khi từ chối, như màn chi tiết). Lời mời không phải của mình, đã hết hạn hoặc đã có người nhận thì server trả 409.
- Kiểm hạn trên app (`expiresAt` ≤ giờ máy) chỉ để đỡ một request; đồng hồ máy sai thì server vẫn chặn.
- Sender bỏ push (`SKIPPED`, `lastError` "Offer expired") khi đã quá `expiresAt`: dispatcher thử lại push tới khoảng 7 phút, lâu hơn một số lời mời. Kiểm trước khi đọc push token. Kênh in-app (`REALTIME`) vẫn gửi.
- Push mang `expiration` = `expiresAt` (giây Unix): Expo/FCM/APNs bỏ push chưa tới máy khi quá hạn.
- Thông báo lời mời không tắt được trong Hồ sơ (không có tùy chọn).

## 7. Event

Không phát event mới. Tiêu thụ `dispatch.offer_created` (`dispatchOfferCreatedSchema`): `NotificationsListener.onDispatchOfferCreated` gọi `send(technicianId, 'dispatch.offer_created', { bookingId, offerId, expiresAt })` với khóa chống trùng `eventId:technicianId`, nên outbox gửi lại không tạo thông báo thứ hai. Chỉ dùng payload của event (không đọc bảng của dispatch). `DispatchProcessor` cũng nghe event này; hai handler độc lập.

## 8. Kiểm thử

- **Unit (server):** listener gửi đúng KTV, đúng khóa, không có `version` trong `data`; nội dung template theo giờ Việt Nam; `channelsFor`/`pushOptionsFor` (còn hạn, đúng hạn, quá hạn, template khác trả `{}`); sender thêm `categoryId`/`channelId`/`expiration`, quá hạn thì `SKIPPED` không đọc token; `ExpoPushClient` gửi các field mới.
- **Unit (app):** `offer-action.spec.ts` đọc payload của listener và của task (`dataString`), bỏ qua chạm thường và push khác; nhận/từ chối gọi đúng API; hết hạn trên máy không gọi API; 409 → hết hạn, 403 → chưa bật nhận việc, lỗi khác → `failed`; gỡ push trước khi gọi API. Màn mở ra và nhãn "Việc mới" của loại mới.
- **E2E** (`backend/test/notifications.e2e-spec.ts`): KTV được mời nhận push có nút, KTV khác không nhận; KTV khác nhận/từ chối bị 409; KTV được mời nhận được và có push "Bạn có đơn mới"; lời mời quá hạn thì push `SKIPPED`.
- **Thủ công trên máy Android thật** (development build mới, mở app một lần sau khi cài để tạo kênh và category):
  1. `pnpm infra:up`, `pnpm dev`, chạy worker. Đăng nhập KTV, bật nhận việc, cho phép thông báo.
  2. Khóa màn hình, app tắt hẳn. Khách đặt đơn để dispatch mời KTV đó → push "Có việc mới" có hai nút trên màn hình khóa. Bấm **Nhận** → push biến mất, hiện "Đã nhận việc"; đơn sang `ASSIGNED`.
  3. Lặp lại với app chạy nền và app đang mở (chỉ một lần gọi API, xem log server).
  4. Bấm **Từ chối** → "Đã từ chối việc", dispatch mời người tiếp theo.
  5. Chờ quá hạn rồi bấm → "Lời mời đã hết hạn".
  6. Tắt nhận việc rồi bấm **Nhận** → "Chưa nhận được việc".
  7. Chạm thông báo kết quả → mở chi tiết công việc.

## 9. Quyết định / câu hỏi mở

| #   | Vấn đề                             | Quyết định                                                                                                                                                                                                                              |
| --- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Bấm nút có mở app không            | Không (`opensAppToForeground: false`): xử lý nền, báo kết quả bằng thông báo trên máy                                                                                                                                                   |
| 2   | Gọi API nào                        | Dùng lại `PUT …/status` và `PUT …/decline` của màn chi tiết công việc; không thêm endpoint                                                                                                                                              |
| 3   | Kênh Android                       | Kênh riêng `job-offers`, mức `HIGH`, hiện đủ trên màn hình khóa (`PUBLIC`); tạo mỗi lần đăng ký push vì push ghi kênh mà máy chưa có sẽ rơi về kênh `default` (expo-notifications 58), mất mức `HIGH` và chế độ hiện trên màn hình khóa |
| 4   | Lời mời quá hạn                    | Server không gửi push (`SKIPPED`) và đặt `expiration`; app kiểm hạn trước khi gọi API                                                                                                                                                   |
| 5   | Tắt được không                     | Không: lời mời là việc của KTV, không có tùy chọn trong Hồ sơ                                                                                                                                                                           |
| 6   | Tên category                       | `job_offer` thay vì `job-offer` như kế hoạch ban đầu: typings của expo-notifications 58 không cho `-` hay `:` trong id category. Kênh `job-offers` và id nút giữ nguyên                                                                 |
| 7   | Push "Bạn có đơn mới" sau khi nhận | Giữ (`booking.status_changed` ASSIGNED cho KTV), vì điều phối tay (HC-60) có thể gán thẳng mà KTV không bấm nhận                                                                                                                        |
| 8   | Từ chối có hỏi lại không           | Không: push không có bước xác nhận, bấm **Từ chối** là từ chối ngay                                                                                                                                                                     |

**Phương án dự phòng:** nếu trên máy thật app tắt hẳn không chạy được JS headless (một số hãng chặn khi tiết kiệm pin), đặt `opensAppToForeground: true` cho nút **Nhận** và cho `onOfferAction` đọc thêm `getLastNotificationResponse()` để xử lý sau khi app mở.

**Rủi ro đã chấp nhận:**

- Task nền và app cùng làm mới phiên (refresh token xoay vòng) có thể làm một bên mất phiên, giống task GPS nền của HC-92.
- Broadcast Android có giới hạn khoảng 10 giây: mạng chậm thì có thể `failed` hoặc không kịp hiện thông báo kết quả.
- Việc Expo chuyển `expiration` thành TTL của FCM chỉ kiểm được bằng push thật.
- Push và mục trong Chuông vẫn còn sau khi lời mời được người khác nhận hoặc hết hạn.
