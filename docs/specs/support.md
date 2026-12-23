# Spec: Ticket và chat hỗ trợ

- Module: support · Người phụ trách: gói 3 · Trạng thái: Đã xong (server)
- Liên quan: HC-59, HC-95 (bot), HC-99 (màn app), HC-78 (màn admin), HC-63 (khiếu nại), HC-124 (ticket tự mở từ đánh giá), ADR-0010, `luong-nghiep-vu.md` mục 7 và 9
- Code: `backend/src/modules/support`, `packages/shared/src/support.ts`

## 1. Mục tiêu

Khách mở yêu cầu hỗ trợ trong app và trò chuyện realtime. Bot trả lời trước; khi khách yêu cầu, khi chuyện liên quan tiền hoặc an toàn, hoặc khi bot không giải quyết được sau 2 lần, ticket chuyển sang hàng đợi nhân viên (ADMIN trên web). Đánh giá thấp hoặc nghiệm thu không đạt cũng tự mở ticket cho nhân viên (mục 3.1).

## 2. Phạm vi

- Trong phạm vi: ticket, tin nhắn, hàng đợi nhân viên, chuyển nhân viên, đóng ticket, ticket tự mở từ đánh giá, sự kiện socket và outbox, API cho bot.
- Ngoài phạm vi:
  - Bot (HC-95).
  - Màn app (HC-99) và màn admin (HC-78).
  - Khiếu nại (HC-63).
  - Push khi có tin mới, trạng thái đã đọc, ghi chú nội bộ của nhân viên (mục 9).

## 3. Luồng

1. Khách `POST /support/tickets` với tin đầu tiên (có thể gắn một lịch hẹn của chính mình).
2. Có bot: ticket ở `BOT`, bot nhận `support.message_created` và trả lời bằng `postBotMessage`. Chưa có bot: ticket vào thẳng `WAITING_STAFF` (lý do `NO_BOT`).
3. Chuyển nhân viên: khách bấm "Gặp nhân viên" (`POST .../handoff`), hoặc bot gọi `handoffToStaff` với lý do `MONEY`, `SAFETY`, `BOT_UNRESOLVED`, `CUSTOMER_REQUEST`.
4. Nhân viên mở hàng đợi (`GET /support/tickets?status=WAITING_STAFF`) và trả lời. Tin đầu tiên của nhân viên nhận ticket: `IN_PROGRESS`, `assigneeId` = người đó. Nhân viên trả lời khi ticket còn ở `BOT` cũng được (lý do `STAFF_TAKEOVER`); bot thôi trả lời.
5. Khách hoặc nhân viên đóng ticket (`RESOLVED`). Ticket đã đóng chỉ xem lại; muốn hỏi tiếp thì mở ticket mới.

### 3.1 Ticket tự mở từ đánh giá (HC-124)

1. Khách gửi đánh giá ([HC-101](HC-101.md)); booking ghi outbox `booking.review_submitted`.
2. Worker của support nghe sự kiện, đọc đánh giá đã lưu qua `BookingQueryService`: `getDisputeContext` cho biết khách, `getOwnedDetail` cho số sao, kết quả nghiệm thu, nhận xét và mã lịch.
3. Mở ticket khi có ít nhất một điều kiện:
   - Số sao chung (`stars`) ≤ 2.
   - Có mục nghiệm thu "Không đạt" (`details.checklist` có giá trị `false`), dù số sao cao.
4. Ticket gắn với lịch đó và vào thẳng `WAITING_STAFF`, kể cả khi bot đang chạy. Người mở và người gửi tin đầu là `SYSTEM`, `handoffReason` là `null`.

Không xét điểm từng tiêu chí (đúng giờ, chất lượng, thái độ). Đánh giá không có `details` chỉ xét số sao.

Tin đầu tiên, khách và nhân viên cùng đọc:

```text
Bạn đã đánh giá 2 sao cho lịch HC-261223-XXXXXXXXXXXX.
Không đạt: "Thợ đã kiểm tra kết quả", "Thợ đã dọn sạch khu vực làm việc"
Nhận xét của bạn: "Còn bụi ở bếp"
Nhân viên HomeCare sẽ xem và phản hồi tại đây.
```

Nhãn và thứ tự các mục theo `customerReviewChecklist`. Bỏ dòng "Không đạt" khi không có mục nào không đạt (kể cả đánh giá không có `details`), bỏ dòng "Nhận xét của bạn" khi khách không viết. Nhận xét giữ nguyên văn, kể cả xuống dòng.

Hệ quả:

- Lịch đã có ticket đang mở vẫn có thêm ticket mới. App khách chỉ hiện ticket đang mở có hoạt động gần nhất của lịch, nên ticket cũ bị che tới khi có tin mới hơn hoặc ticket này đã đóng.
- Khách nhắn trong ticket này thì nhân viên trả lời, bot im. App chưa có nút đóng ticket nên chỉ nhân viên đóng được.
- Khách không nhận thông báo khi ticket được mở, và chưa có push khi nhân viên trả lời (mục 9, câu 1). Khách chỉ thấy khi tự mở chat hỗ trợ của lịch.
- Sự kiện đã phát trước khi có listener không phát lại, nên đánh giá cũ không có ticket.

## 4. API (hợp đồng)

Tiền tố `/api/v1`. Vai trò: `CUSTOMER` thấy ticket của mình, `ADMIN` thấy mọi ticket, vai trò khác nhận 403. Ticket không tồn tại hoặc của khách khác: 404 `NOT_FOUND`.

| Method | Path                                  | Vai trò         | Request                                               | Response             | Lỗi (`code`)                                               |
| ------ | ------------------------------------- | --------------- | ----------------------------------------------------- | -------------------- | ---------------------------------------------------------- |
| POST   | `/support/tickets`                    | CUSTOMER        | `createSupportTicketSchema` `{ bookingId?, message }` | 201 `SupportTicket`  | `VALIDATION_FAILED`, `NOT_FOUND` (lịch hẹn không của mình) |
| GET    | `/support/tickets`                    | CUSTOMER, ADMIN | `supportTicketsQuerySchema` `?status&before&limit`    | `SupportTicketPage`  | `NOT_FOUND` (con trỏ `before` sai)                         |
| GET    | `/support/tickets/:ticketId`          | CUSTOMER, ADMIN |                                                       | `SupportTicket`      | `NOT_FOUND`                                                |
| GET    | `/support/tickets/:ticketId/messages` | CUSTOMER, ADMIN | `supportMessagesQuerySchema` `?before&limit`          | `SupportMessagePage` | `NOT_FOUND`                                                |
| POST   | `/support/tickets/:ticketId/messages` | CUSTOMER, ADMIN | `sendSupportMessageSchema` `{ body }` (1–2000 ký tự)  | 201 `SupportMessage` | `NOT_FOUND`, `SUPPORT_TICKET_RESOLVED` (409)               |
| POST   | `/support/tickets/:ticketId/handoff`  | CUSTOMER        |                                                       | 200 `SupportTicket`  | `NOT_FOUND`, `SUPPORT_TICKET_RESOLVED` (409)               |
| POST   | `/support/tickets/:ticketId/resolve`  | CUSTOMER, ADMIN |                                                       | 200 `SupportTicket`  | `NOT_FOUND`                                                |

- Danh sách ticket xếp theo `lastMessageAt` giảm dần; tin nhắn mới nhất trước. `nextCursor` truyền lại vào `before`.
- `handoff` chỉ đổi ticket đang ở `BOT`; ở trạng thái khác trả ticket nguyên trạng. `resolve` ticket đã đóng trả ticket nguyên trạng.
- Khách không thấy nhân viên nào trả lời: tin nhắn không có `senderId`, `assigneeId` chỉ trả cho ADMIN qua REST (khách và sự kiện socket luôn nhận `null`).

### 4.1 Socket

Màn ticket gửi `ticket.watch` `{ ticketId }` (khách: ticket của mình, ADMIN: mọi ticket; còn lại ack `NOT_FOUND`). Sự kiện vào phòng `ticket:{ticketId}`:

| Sự kiện                   | Payload          | Khi nào                                    |
| ------------------------- | ---------------- | ------------------------------------------ |
| `support.message_created` | `SupportMessage` | Có tin mới (khách, nhân viên, bot)         |
| `support.ticket_updated`  | `SupportTicket`  | Ticket đổi trạng thái (chuyển, nhận, đóng) |

Ticket mới tạo không phát sự kiện. Hàng đợi của nhân viên chưa có sự kiện riêng: màn admin tải lại danh sách (mục 9). Sau khi nối lại socket: gửi lại `ticket.watch` và tải lại qua REST.

### 4.2 API cho bot (HC-95)

HC-95 import `SupportTicketsModule` (chạy được ở cả `api` và `worker`), không sửa code trong `modules/support`.

| Hàm                                                                                   | Ý nghĩa                                                                                                                                                                       |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SupportBotSwitch.enable()`                                                           | Gọi ở `onModuleInit` của role `api` khi bot đã cấu hình. Chưa gọi thì ticket mới vào thẳng hàng đợi nhân viên.                                                                |
| `SupportTicketService.getBotContext(ticketId, limit = 30)`                            | Ticket và các tin gần nhất (cũ trước). `null` nếu không có ticket.                                                                                                            |
| `SupportTicketService.postBotMessage({ ticketId, replyToMessageId, body })`           | Trả lời một tin của khách trong ticket đó (tin khác: 404). Gọi lại với cùng `replyToMessageId` trả về câu trả lời cũ. Ticket không còn ở `BOT`: trả `null`, không lưu.        |
| `SupportTicketService.handoffToStaff({ ticketId, reason })`                           | `BOT → WAITING_STAFF`. Ticket không ở `BOT`: không đổi gì.                                                                                                                    |
| `SupportTicketService.create(customerId, { bookingId?, message }, { handoffReason })` | Mở ticket thay khách, vào thẳng hàng đợi nhân viên với lý do đã cho (công cụ `handoff_to_staff` từ màn Đặt lịch bằng chat). Không truyền `handoffReason` thì như khách tự mở. |

Bot đếm "2 lần không giải quyết được" từ các tin trong `getBotContext`; support không lưu số lần.

## 5. Dữ liệu

`prisma/schema/support.prisma`, migration `20261218090000_support_tickets` (chỉ thêm bảng, tương thích ngược). Không có relation sang bảng của module khác.

- `support_tickets`: `customer_id`, `booking_id?`, `status`, `handoff_reason?`, `assignee_id?`, `last_message_at`, `resolved_at?`, `source_review_booking_id?`. Index `(customer_id, last_message_at, id)` cho danh sách của khách, `(status, last_message_at, id)` cho hàng đợi.
- `support_messages`: `ticket_id`, `sender_kind` (`CUSTOMER | STAFF | BOT | SYSTEM`), `sender_id?`, `body`, `reply_to_id?` (duy nhất: mỗi tin của khách chỉ có một câu trả lời của bot).
- `support_ticket_history`: mỗi lần đổi trạng thái, kể cả lúc tạo (`from_status` null), có người làm và lý do.

HC-124 thêm `support_tickets.source_review_booking_id` (migration `20261223113000_support_ticket_source_review`): id của lịch có đánh giá khiến ticket được mở, `null` với mọi ticket khác. Migration chỉ thêm một cột cho phép null và một unique index, tương thích ngược. Cột chỉ dùng ở server, không trả qua API.

## 6. Quy tắc nghiệp vụ và chống bypass

| Từ \ Sang       | `WAITING_STAFF`           | `IN_PROGRESS`              | `RESOLVED`       |
| --------------- | ------------------------- | -------------------------- | ---------------- |
| `BOT`           | Khách yêu cầu, bot chuyển | Nhân viên trả lời          | Khách, nhân viên |
| `WAITING_STAFF` |                           | Nhân viên trả lời đầu tiên | Khách, nhân viên |
| `IN_PROGRESS`   |                           |                            | Khách, nhân viên |

- Bảng ở `domain/support-ticket.state.ts`. Mỗi thay đổi khóa dòng ticket (`SELECT ... FOR UPDATE`) rồi ghi trạng thái, lịch sử, audit (`support.ticket_opened`, `support.ticket_waiting_staff`, `support.ticket_in_progress`, `support.ticket_resolved`) và outbox trong một transaction. Hai lệnh trên cùng ticket chạy lần lượt, kể cả ở các replica khác nhau.
- Client chỉ gửi id và nội dung. Người gửi, trạng thái, người nhận ticket, lý do đều do server quyết.
- Mọi truy vấn của khách lọc theo `customer_id`. Ticket của người khác trả 404 để không dò được id.
- Ticket tự mở (mục 3.1): mỗi lịch có nhiều nhất một, do `source_review_booking_id` là duy nhất. Lệnh tạo ticket chạy đầu tiên trong transaction và bỏ qua khi trùng (`ON CONFLICT DO NOTHING`); đã trùng thì không ghi thêm tin, lịch sử, audit hay outbox, kể cả khi ticket cũ đã đóng.
- Khách không tự tạo được ticket loại này: không có route, `POST /support/tickets` từ chối trường lạ. Khách và nội dung ticket lấy từ lịch và đánh giá đã lưu.
- Không che số điện thoại trong chat hỗ trợ (khác chat khách–thợ): khách có thể cần đưa số cho nhân viên.

- PAY-6 dùng Chat hỗ trợ có bookingId khi khách cần báo thông tin thu tiền mặt sai hoặc đã trả mà bị báo nợ. Khiếu nại CASH_MISMATCH cũ giữ mã loại và payment_id để admin tiếp tục xử lý qua resolve hoặc reject.

## 7. Event (outbox)

| Event                           | Payload (zod ở `packages/shared`)       | Khi nào                                      |
| ------------------------------- | --------------------------------------- | -------------------------------------------- |
| `support.message_created`       | `supportMessageCreatedEventSchema`      | Mọi tin mới, có `senderKind`, `ticketStatus` |
| `support.ticket_status_changed` | `supportTicketStatusChangedEventSchema` | Tạo ticket (`from` null) và mỗi lần đổi      |

Bot chỉ xử lý tin `senderKind = CUSTOMER` khi `ticketStatus = BOT`. Handler phải idempotent (relay giao ít nhất một lần); `postBotMessage` đã chống trả lời hai lần.

Sự kiện support nghe để mở ticket (chỉ ở role `worker`):

| Event                      | Phát bởi | Xử lý                                                                                                                                                                                                      |
| -------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `booking.review_submitted` | booking  | Mở ticket theo mục 3.1. Chỉ lấy `bookingId` từ payload; schema khai trong listener, không `.strict()` vì payload còn trường khác. Lỗi thì relay giao lại, tối đa 10 lần (ADR-0006), sau đó phải xử lý tay. |

## 8. Kiểm thử

- Unit: `domain/support-ticket.state.spec.ts` (bảng trạng thái), `realtime.emitter.spec.ts` (phát vào phòng ticket), `domain/review-ticket.policy.spec.ts` (điều kiện mở, gồm điểm tiêu chí thấp và đánh giá không có `details`; nội dung tin), `listener/low-review.listener.spec.ts` (chỉ mở khi đủ điều kiện; payload sai hoặc lỗi thì ném để relay giao lại).
- E2E `test/support-tickets.e2e-spec.ts`:
  - Tạo ticket kèm lịch sử, audit, outbox; gắn lịch hẹn của mình, từ chối lịch hẹn của người khác; zod strict.
  - Bị từ chối: 401 không token, 403 thợ ở mọi route, 403 nhân viên tạo ticket hoặc bấm handoff, 404 khách khác ở mọi route (IDOR), `ticket.watch` của người ngoài.
  - Nhân viên nhận ticket, hai bên nhận tin qua socket; đóng ticket rồi 409; phân trang.
  - Hợp đồng bot: tin bot, gọi lại không trả lời hai lần, chuyển nhân viên, bot im sau khi chuyển, khách yêu cầu nhân viên, nhân viên giành từ bot.
- E2E `test/support-review-ticket.e2e-spec.ts` (HC-124), đánh giá qua API rồi giao sự kiện cho worker:
  - 2 sao, mọi mục đều đạt: đúng 1 ticket `WAITING_STAFF` của khách, gắn đúng lịch, `handoffReason` null, một tin `SYSTEM`.
  - 5 sao có mục "Không đạt": có ticket. 3 sao và mọi mục đều đạt: không có ticket.
  - Lịch đã có ticket đang mở: vẫn thêm 1 ticket.
  - Giao trùng (lần lượt, song song, sau khi ticket đã đóng): vẫn 1 ticket, 1 tin, không thêm lịch sử, audit hay outbox của việc mở ticket.
  - Lần giao đầu lỗi giữa chừng: không để lại ticket; giao lại thì có đúng 1 ticket, 1 tin.

## 9. Câu hỏi mở

1. Push cho khách khi nhân viên trả lời lúc app đóng (qua `notifications`, cần loại thông báo mới).
2. Sự kiện cho hàng đợi nhân viên (phòng `staff` hoặc gửi vào phòng `user` của từng ADMIN). Hiện màn admin tải lại danh sách.
3. Trạng thái đã đọc và số tin chưa đọc cho nút mở chat hỗ trợ (HC-99).
4. Ghi chú nội bộ của nhân viên (HC-78): thêm loại tin chỉ ADMIN thấy.
5. Giới hạn số ticket đang mở của một khách: hiện không giới hạn, chỉ có rate limit chung.
