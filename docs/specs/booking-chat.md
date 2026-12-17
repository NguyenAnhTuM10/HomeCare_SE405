# Spec: Chat khách–thợ theo booking, ẩn số điện thoại (HC-45)

- Module: support · Người phụ trách: Gói 3 · Trạng thái: **Đã duyệt** (05/12/2026, người làm gói 3), đã triển khai
- Liên quan: HC-45; màn chat trên app: HC-94 ([mobile-booking-chat.md](mobile-booking-chat.md)); sau HC-24 (đã merge). [realtime.md](realtime.md), [luong-nghiep-vu.md](luong-nghiep-vu.md) mục 5.4 và bảng TEC-4, [rà soát 23/11](../review/2026-11-23-ra-soat-nghiep-vu.md) TEC-3, TEC-4
- Code: `backend/src/modules/support` (chia layer theo [module-layout.md](../architecture/module-layout.md)), `BookingQueryService.getChatContext` trong `backend/src/modules/booking`, `packages/shared/src/chat.ts`

## 1. Mục tiêu

Khách và KTV được gán nhắn tin cho nhau trong app, không cần biết số điện thoại của nhau, để giao dịch ở lại trên sàn.

Thành công khi:

- Hai bên gửi, nhận và thấy trạng thái đã đọc, kể cả khi nối vào hai replica khác nhau.
- Số điện thoại và link mạng xã hội trong tin nhắn bị che trước khi lưu.
- Người ngoài booking không đọc, không gửi và không dò được booking.
- KTV hết quyền theo đúng mốc thời gian ở mục 6.1.

## 2. Phạm vi

**Trong phạm vi**

- API: xem trạng thái chat, lấy lịch sử, gửi tin, đánh dấu đã đọc.
- Che số điện thoại, link mạng xã hội; đếm số lần vi phạm của mỗi người.
- Đóng và ẩn chat theo trạng thái và thời gian của booking.
- Sự kiện realtime cho tin mới và đã đọc.
- Giảm `maxHttpBufferSize` của Socket.IO (câu hỏi 10 của [realtime.md](realtime.md) giao cho HC-45).
- Phần đọc booking tối thiểu mà chat cần (mục 4.4).

**Ngoài phạm vi**

- Màn chat trên app (HC-94), socket client mobile (HC-87).
- Gửi ảnh hoặc tệp.
- Push khi có tin mới.
- Admin đọc nội dung chat; xử phạt người vi phạm.
- Chat hỗ trợ và ticket (HC-59).
- Tạo booking, gán KTV, đổi trạng thái (HC-18, HC-33, điều phối).

## 3. Luồng người dùng

1. Khách hoặc KTV mở chi tiết lịch / chi tiết job, bấm chat.
2. App gọi `GET /chats/:bookingId` để biết chat đang mở hay chỉ đọc, và số tin chưa đọc.
3. App gọi `GET /chats/:bookingId/messages` để lấy lịch sử.
4. Gửi tin qua REST. Server kiểm tra quyền, che nội dung, lưu, rồi phát sự kiện cho cả hai bên.
5. Khi người nhận xem tin, app gọi `POST /chats/:bookingId/read`; người gửi thấy trạng thái đã đọc.
6. Mất kết nối rồi nối lại: app tải lại bằng REST, vì sự kiện không được gửi bù.

```mermaid
sequenceDiagram
  participant K as App khách
  participant A as API
  participant BK as booking
  participant DB as Postgres
  participant T as App KTV
  K->>A: POST /chats/{bookingId}/messages
  A->>BK: getChatContext(bookingId)
  BK-->>A: khách, KTV, trạng thái, thời điểm kết thúc
  A->>A: kiểm tra quyền và chế độ, che nội dung
  A->>DB: lưu tin
  A-->>K: 201 tin đã che
  A-->>T: chat.message_created (phòng user)
  A-->>K: chat.message_created (thiết bị khác của khách)
```

Gửi tin đi qua REST chứ không qua socket: dùng lại được xác thực, validation, rate limit sẵn có, và phiên bị thu hồi bị chặn ở từng request (socket chỉ kiểm tra lúc handshake).

## 4. API (hợp đồng)

### 4.1 REST (`/api/v1`)

Mọi route cần đăng nhập. "Người trong chat" là khách của booking hoặc KTV đang được gán.

| Method | Path                         | Request (zod schema)                                                    | Response                                                               | Lỗi (`code`)                                                                                |
| ------ | ---------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| GET    | `/chats/:bookingId`          | –                                                                       | `{ bookingId, mode: 'OPEN' \| 'READ_ONLY', unreadCount }`              | `UNAUTHENTICATED`, `NOT_FOUND`                                                              |
| GET    | `/chats/:bookingId/messages` | `chatMessagesQuerySchema`: `before?`, `limit` (mặc định 30, tối đa 100) | `{ items: ChatMessage[], nextCursor: string \| null }`, mới nhất trước | `UNAUTHENTICATED`, `NOT_FOUND`, `VALIDATION_FAILED`                                         |
| POST   | `/chats/:bookingId/messages` | `sendChatMessageSchema`: `body` (đã trim, 1–1000 ký tự)                 | 201 `ChatMessage`                                                      | `UNAUTHENTICATED`, `NOT_FOUND`, `CHAT_READ_ONLY` (409), `VALIDATION_FAILED`, `RATE_LIMITED` |
| POST   | `/chats/:bookingId/read`     | `markChatReadSchema`: `upToMessageId`                                   | `{ unreadCount }`                                                      | `UNAUTHENTICATED`, `NOT_FOUND`, `VALIDATION_FAILED`                                         |

```ts
interface ChatMessage {
  id: string;
  bookingId: string;
  senderRole: 'CUSTOMER' | 'TECHNICIAN';
  body: string; // đã che
  masked: boolean; // app dùng để cảnh báo người gửi
  createdAt: string;
  readAt: string | null; // người nhận đã đọc
}
```

- Phân trang bằng con trỏ (`before` là id tin cũ nhất đang có), không dùng `page`/`pageSize` như `identity`: tin mới làm lệch trang.
- Đánh dấu đã đọc áp dụng cho tin của **bên kia** tính đến `upToMessageId`, để tin đến sau lúc app tải danh sách không bị tính là đã đọc. Vẫn dùng được khi chat chỉ đọc.
- `before` hoặc `upToMessageId` không thuộc cuộc chat này: `NOT_FOUND`.
- Rate limit: dùng giới hạn chung hiện có (120 request/phút), không thêm giới hạn riêng.

### 4.2 Realtime (server → client)

| Sự kiện                | Phát vào                     | Payload                                            |
| ---------------------- | ---------------------------- | -------------------------------------------------- |
| `chat.message_created` | `user:{khách}`, `user:{KTV}` | `ChatMessage`                                      |
| `chat.read`            | `user:{khách}`, `user:{KTV}` | `{ bookingId, readerRole, upToMessageId, readAt }` |

Phát vào phòng `user`, không dùng phòng `booking`: client không phải `booking.watch`, không phụ thuộc checker của gói A, và người mất quyền không còn nhận được gì mà không cần đá khỏi phòng.

### 4.3 Bổ sung trong `packages/shared`

- `chat.ts`: ba schema ở mục 4.1 (`.strict()`), kiểu `ChatMessage`, payload `chat.read`.
- `realtime.ts`: thêm `ServerEvent.CHAT_MESSAGE_CREATED`, `ServerEvent.CHAT_READ`.
- `errors.ts`: thêm `CHAT_READ_ONLY`.

### 4.4 Hợp đồng với module `booking` (cần gói A review)

`support` không được query bảng của `booking` (quy tắc 1 trong `CLAUDE.md`). HC-45 thêm một hàm đọc vào `BookingQueryService` có sẵn của `booking` (HC-18):

```ts
// backend/src/modules/booking/index.ts
export interface BookingChatContext {
  customerId: string;
  technicianId: string | null; // user id của KTV
  status: BookingStatus;
  endedAt: Date | null; // lúc chuyển sang COMPLETED hoặc CANCELLED (booking_status_history); null nếu chưa kết thúc hoặc thiếu lịch sử
}

export class BookingQueryService {
  getChatContext(bookingId: string, tx?: DbClient): Promise<BookingChatContext | null>;
}
```

Câu truy vấn nằm ở `BookingRepository.findChatContext`. Không có booking thì trả `null` (không ném 404) để `support` trả cùng một lỗi cho mọi trường hợp không được xem. Gói A giữ chữ ký, được đổi phần bên trong.

## 5. Dữ liệu

File mới `backend/prisma/schema/support.prisma`. Một bảng, không cần bảng "cuộc chat": một cuộc chat được xác định bởi cặp (booking, KTV).

```prisma
enum ChatMaskKind {
  PHONE
  LINK
}

model ChatMessage {
  id           String         @id @default(uuid(7)) @db.Uuid
  bookingId    String         @map("booking_id") @db.Uuid
  technicianId String         @map("technician_id") @db.Uuid
  senderId     String         @map("sender_id") @db.Uuid
  senderRole   UserRole       @map("sender_role")
  body         String
  maskedKinds  ChatMaskKind[] @map("masked_kinds")
  readAt       DateTime?      @map("read_at") @db.Timestamptz(3)
  createdAt    DateTime       @default(now()) @map("created_at") @db.Timestamptz(3)

  @@index([bookingId, technicianId, createdAt, id])
  @@index([senderId])
  @@map("chat_messages")
}
```

- Không khai báo relation sang `bookings` hay `users`, để không phải sửa schema của gói khác.
- Chỉ thêm bảng và enum mới, tương thích ngược.
- **Không lưu nội dung gốc** của tin bị che.

## 6. Quy tắc nghiệp vụ & chống bypass

### 6.1 Ai thấy gì, khi nào

| Trạng thái booking                                                     | Khách của booking | KTV đang được gán |
| ---------------------------------------------------------------------- | ----------------- | ----------------- |
| `PENDING_DISPATCH` (chưa có KTV, kể cả sau khi KTV bỏ việc)            | 404               | –                 |
| `ASSIGNED`, `EN_ROUTE`, `ARRIVED`, `IN_PROGRESS`, `WORK_DONE`          | `OPEN`            | `OPEN`            |
| `COMPLETED`, đến hết 24 giờ                                            | `OPEN`            | `OPEN`            |
| `COMPLETED`, sau 24 giờ đến hết 7 ngày                                 | `READ_ONLY`       | `READ_ONLY`       |
| `COMPLETED`, sau 7 ngày                                                | `READ_ONLY`       | 404               |
| `CANCELLED` còn KTV gán, đến hết 7 ngày                                | `READ_ONLY`       | `READ_ONLY`       |
| `CANCELLED` còn KTV gán, sau 7 ngày                                    | `READ_ONLY`       | 404               |
| `CANCELLED` không còn KTV (hủy khi chưa gán, hoặc sau khi KTV bỏ việc) | 404               | –                 |

"Đến hết" tính cả đúng mốc (`<=`), giống cách `technician.service` tính mốc 24 giờ (TEC-4).

- Chế độ được tính lúc có request, từ `status`, `endedAt` và giờ server. Không cần job định kỳ.
- Thời điểm kết thúc lấy từ dòng `booking_status_history` sang `COMPLETED` / `CANCELLED`. Thiếu dòng đó (chỉ gặp với dữ liệu ghi tay) thì coi như đã kết thúc từ lâu: khách `READ_ONLY`, KTV 404.
- **Đổi KTV:** chỉ xảy ra qua `ASSIGNED → PENDING_DISPATCH` (KTV bỏ việc, gỡ KTV) rồi `PENDING_DISPATCH → ASSIGNED`. Ở giữa hai bước, cả khách lẫn KTV cũ nhận 404. Sau đó cuộc chat gắn với KTV mới: KTV cũ nhận 404; KTV mới và khách thấy cuộc chat trống. Tin cũ vẫn nằm trong database. Nếu chính KTV cũ nhận lại cùng booking thì cuộc chat cũ hiện lại.
- `WORK_DONE` chưa thanh toán (ghi nợ, mục 5.6) có thể kéo dài; chat vẫn `OPEN` đến khi booking sang `COMPLETED`.
- Mọi người khác, kể cả admin và booking không tồn tại: `NOT_FOUND`.

### 6.2 Chống bypass

- Người gửi, vai trò, KTV của cuộc chat lấy từ token và `booking`, không nhận từ client.
- Che nội dung ở server, trước khi lưu. Mọi đường đọc (REST, realtime) chỉ có bản đã che.
- Không ghi nội dung tin nhắn vào log.
- API không trả số điện thoại, email hay tên của bên kia.

### 6.3 Quy tắc che

Chuẩn hóa Unicode NFKC và bỏ ký tự ẩn (zero-width) rồi mới dò.

| Loại    | Nhận diện                                                                                                                                                                                                          | Thay bằng               |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| `PHONE` | Di động (`0` hoặc `84` + `3/5/7/8/9` + 8 số) và cố định (`02` + 9 số), cho phép cách, chấm, gạch, ngoặc giữa các số; số viết bằng chữ tiếng Việt có dấu ("không chín một…"), kể cả trộn số và chữ                  | `[đã ẩn số điện thoại]` |
| `LINK`  | `zalo.me`, `zaloapp.com`, `facebook.com`, `fb.com`, `fb.me`, `fb.watch`, `m.me`, `messenger.com`, `instagram.com`, `tiktok.com`, `t.me`, `telegram.me`, `wa.me`, kể cả có cách quanh dấu chấm (trừ `m.me`, `t.me`) | `[đã ẩn liên kết]`      |

Dấu `+` hoặc `(` ngay trước số cũng bị che cùng số.

Ví dụ phải che: `0912.345.678`, `0 9 1 2 3 4 5 6 7 8`, `+84 912 345 678`, `(028) 3822 1234`, `không chín một hai ba bốn năm sáu bảy tám`, `fb . com/abc`.

Ví dụ phải giữ nguyên: `giá 1.500.000đ`, `9h30 ngày 05/12/2026`, `nhà số 12/34`, `mã đơn HC-000123`, `không, một lần thôi`, `mình dùng zalo không`.

**Chưa chặn được** (chấp nhận): chữ `O` thay số 0, số viết chữ không dấu hoặc tiếng Anh, chia số ra nhiều tin, gửi trong ảnh.

### 6.4 Đếm vi phạm

Một tin có nội dung bị che tính là **một** lần vi phạm của người gửi, dù tin đó có nhiều số. Số lần = đếm tin của người đó có `maskedKinds` không rỗng, trên mọi booking. `support/index.ts` export `getContactViolationCount(userId)` cho nơi cần dùng sau này. Chưa có xử phạt và chưa có endpoint xem.

## 7. Event

- Không phát và không tiêu thụ sự kiện outbox. Gửi tin và đã đọc không đổi trạng thái nghiệp vụ nên không ghi audit.
- [luong-nghiep-vu.md](luong-nghiep-vu.md) mục 11 ghi `support` nghe `booking.status_changed`. Chat không cần, vì chế độ được tính lúc có request.
- Sự kiện realtime được phát sau khi lưu xong, trong role `api` bằng `RealtimeService.emitToUser`. Phát lỗi không làm hỏng request; client tải lại bằng REST.

## 8. Kiểm thử

**Unit**

- Che nội dung: toàn bộ ví dụ phải che và phải giữ ở mục 6.3, tin có cả số và link, nhiều số trong một tin.
- Tính chế độ chat: mọi hàng của bảng 6.1, đúng các mốc 24 giờ và 7 ngày.

**E2E** (`backend/test/support-chat.e2e-spec.ts`; dữ liệu booking tạo trực tiếp trong database test)

| Ca                                               | Kết quả mong đợi                                                       |
| ------------------------------------------------ | ---------------------------------------------------------------------- |
| Không có token                                   | 401 `UNAUTHENTICATED`                                                  |
| Khách khác, KTV khác, admin (IDOR)               | 404 `NOT_FOUND` trên cả 4 route                                        |
| Booking chưa gán KTV, hoặc không tồn tại         | 404                                                                    |
| Khách gửi, KTV đọc lịch sử                       | Thấy tin, đúng `senderRole`                                            |
| Gửi tin có số điện thoại                         | Response, database và sự kiện đều đã che; số vi phạm tăng 1            |
| Đánh dấu đã đọc đến một tin                      | Chỉ tin của bên kia đến mốc đó có `readAt`; người gửi nhận `chat.read` |
| Gửi khi `COMPLETED` quá 24 giờ, hoặc `CANCELLED` | 409 `CHAT_READ_ONLY`                                                   |
| KTV đọc sau 7 ngày                               | 404; khách vẫn đọc được                                                |
| Đổi KTV                                          | KTV cũ 404; KTV mới không thấy tin cũ                                  |
| Body rỗng, quá 1000 ký tự, thừa field            | 400 `VALIDATION_FAILED`                                                |
| Hai client socket khách và KTV                   | Người nhận có `chat.message_created`; người ngoài không có             |
| Phân trang `before`                              | Không trùng, không sót                                                 |

## 9. Câu hỏi mở

Người làm gói 3 duyệt spec ngày 05/12/2026 và chọn làm theo mọi đề xuất dưới đây. **Lead và gói A chưa xác nhận** câu 1, 2, 3, 6, 8, 11; mô tả HC-45 trên Jira chưa sửa theo câu 2.

| #   | Câu hỏi                                                                                                                                       | Đề xuất                                                                                                                   | Ai chốt      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------ |
| 1   | `booking` chưa có code. Gói 3 được thêm service đọc ở mục 4.4 không?                                                                          | Được, gói A review. Phương án khác: `support` khai báo interface, `booking` cài sau; khi đó chat chỉ chạy được trong test | Lead / gói A |
| 2   | Khi nào chat chỉ đọc? Ticket và rà soát ghi "sau 7 ngày kể từ `COMPLETED`"; `luong-nghiep-vu.md` ghi mở đến 24 giờ, chỉ đọc đến 7 ngày rồi ẩn | Theo `luong-nghiep-vu.md` (tài liệu chuẩn về nghiệp vụ), rồi sửa mô tả HC-45                                              | Bạn, Lead    |
| 3   | Booking bị hủy thì chat ra sao? Tài liệu chưa nói                                                                                             | Chỉ đọc ngay, ẩn với KTV sau 7 ngày                                                                                       | Bạn, Lead    |
| 4   | Sau 7 ngày có ẩn cả với khách không?                                                                                                          | Không, chỉ ẩn với KTV                                                                                                     | Bạn          |
| 5   | Đổi KTV thì khách có cần đọc lại chat với KTV cũ?                                                                                             | Không                                                                                                                     | Bạn          |
| 6   | Có lưu nội dung gốc để xử khiếu nại?                                                                                                          | Không lưu                                                                                                                 | Lead         |
| 7   | Có cần endpoint admin xem số lần vi phạm?                                                                                                     | Để sau, làm cùng màn admin cần nó                                                                                         | Bạn          |
| 8   | Push khi có tin mới? Không có thì người nhận chỉ biết khi mở app                                                                              | Ticket riêng, sau khi HC-44 PR 2 xong                                                                                     | Lead         |
| 9   | App gửi lại khi mạng yếu có thể tạo tin trùng. Thêm `clientMessageId` chống trùng?                                                            | Chưa thêm; HC-94 khóa nút gửi khi chờ, tải lại danh sách khi lỗi mạng (mobile-booking-chat.md)                            | Bạn          |
| 10  | `maxHttpBufferSize` bao nhiêu?                                                                                                                | 16 KB: tin nhắn đi qua REST, client chỉ gửi sự kiện nhỏ qua socket                                                        | Gói 3        |
| 11  | DoD audit/outbox và ảnh so sánh màn hình có áp dụng?                                                                                          | Không: không đổi trạng thái, không có màn hình                                                                            | Lead         |

## 10. Kế hoạch triển khai

Một PR vào `dev`, nhánh `feat/HC-45-support-booking-chat` tạo từ `dev`.

1. `packages/shared`: schema, sự kiện, mã lỗi.
2. Hàm che nội dung và hàm tính chế độ, viết test trước.
3. `support.prisma` và migration.
4. `BookingQueryService.getChatContext`.
5. Module `support`: service, controller, phát realtime.
6. `maxHttpBufferSize` trong `modules/realtime`.
7. E2E, chạy `homecare-reviewer`.

**Reviewer:** ít nhất 2 người vì chạm `packages/shared`; trong đó có gói A cho `modules/booking`.

**Chú ý:** PR của HC-44 cũng sửa `app.module.ts` và `packages/shared/src/index.ts`, nên PR merge sau sẽ phải giải conflict nhỏ.

## 11. Thay đổi khi triển khai (05/12/2026, cập nhật 07/12/2026)

Những điểm code khác hoặc chi tiết hơn bản đã duyệt:

| Mục | Thay đổi                                                                                                                                                                                                                                                                                                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 6.4 | Đếm vi phạm là method `ChatService.getContactViolationCount(userId)`, export qua `support/index.ts` (bản duyệt ghi là hàm).                                                                                                                                                                                                          |
| 4.4 | Booking đã `COMPLETED` / `CANCELLED` mà không có dòng lịch sử tương ứng thì `endedAt` = `null`, chat coi như đã kết thúc từ lâu (khách chỉ đọc, KTV 404), giống `technician.service`. Theo quy tắc mọi lần chuyển đều ghi lịch sử, nên chỉ gặp với dữ liệu ghi tay. (Bản 05/12 lấy `updatedAt`, bỏ vì cột này đổi theo mọi lần ghi.) |
| 4.2 | `chat.read` chỉ được phát khi có ít nhất một tin vừa được đánh dấu đã đọc.                                                                                                                                                                                                                                                           |
| 4.1 | Giới hạn 1000 ký tự tính trên nội dung người dùng gửi (đã trim), trước khi che; bản đã che có thể dài hơn. `POST /read` trả 200.                                                                                                                                                                                                     |
| 6.3 | Thêm: che cả `+` / `(` đứng ngay trước số; nhận số bắt đầu bằng `84` viết bằng chữ ("tám tư chín…").                                                                                                                                                                                                                                 |
| 2   | `maxHttpBufferSize` = 16 KB, hằng `MAX_SOCKET_PACKET_BYTES` trong `realtime/redis-io.adapter.ts`.                                                                                                                                                                                                                                    |
| 5   | Migration `20261207000000_support_chat` viết tay (môi trường làm việc không tải được Prisma schema engine). Cần chạy `pnpm db:migrate` để xác nhận không lệch schema.                                                                                                                                                                |
| 4.4 | 07/12: `dev` đã có module `booking` (HC-18). Bỏ bản `modules/booking` tự thêm; `getChatContext` thêm vào `BookingQueryService` và `BookingRepository` của `dev`, `status` dùng kiểu `BookingStatus`. Migration đổi tên thành `20261207000000` để chạy sau migration của HC-18.                                                       |
| 2   | 07/12: module `support` chia thư mục `controller/`, `dto/`, `service/`, `domain/`, `repository/`, `mapper/` theo [module-layout.md](../architecture/module-layout.md); controller khai báo `@Authenticated()` theo quy tắc chặn route chưa khai báo (#40).                                                                           |
| 6.1 | 07/12: mốc 24 giờ và 7 ngày tính cả đúng mốc (`<=`); thêm dòng `CANCELLED` không còn KTV (404 cả hai); ghi rõ đổi KTV đi qua `PENDING_DISPATCH`, KTV cũ nhận lại thì thấy tin cũ, `WORK_DONE` chưa thanh toán vẫn mở. E2E đổi KTV và hủy sau khi KTV bỏ việc chạy qua `BookingTransitionService` thật.                               |
