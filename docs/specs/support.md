# Spec: Ticket và chat hỗ trợ

- Module: support · Người phụ trách: gói 3 · Trạng thái: Đã xong (server)
- Liên quan: HC-59, HC-95 (bot), HC-99 (màn app), HC-78 (màn admin), HC-63 (khiếu nại), ADR-0010, `luong-nghiep-vu.md` mục 7 và 9
- Code: `backend/src/modules/support`, `packages/shared/src/support.ts`

## 1. Mục tiêu

Khách mở yêu cầu hỗ trợ trong app và trò chuyện realtime. Bot trả lời trước; khi khách yêu cầu, khi chuyện liên quan tiền hoặc an toàn, hoặc khi bot không giải quyết được sau 2 lần, ticket chuyển sang hàng đợi nhân viên (ADMIN trên web).

## 2. Phạm vi

- Trong phạm vi: ticket, tin nhắn, hàng đợi nhân viên, chuyển nhân viên, đóng ticket, sự kiện socket và outbox, API cho bot.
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

- `support_tickets`: `customer_id`, `booking_id?`, `status`, `handoff_reason?`, `assignee_id?`, `last_message_at`, `resolved_at?`. Index `(customer_id, last_message_at, id)` cho danh sách của khách, `(status, last_message_at, id)` cho hàng đợi.
- `support_messages`: `ticket_id`, `sender_kind` (`CUSTOMER | STAFF | BOT | SYSTEM`), `sender_id?`, `body`, `reply_to_id?` (duy nhất: mỗi tin của khách chỉ có một câu trả lời của bot).
- `support_ticket_history`: mỗi lần đổi trạng thái, kể cả lúc tạo (`from_status` null), có người làm và lý do.

## 6. Quy tắc nghiệp vụ và chống bypass

| Từ \ Sang       | `WAITING_STAFF`           | `IN_PROGRESS`              | `RESOLVED`       |
| --------------- | ------------------------- | -------------------------- | ---------------- |
| `BOT`           | Khách yêu cầu, bot chuyển | Nhân viên trả lời          | Khách, nhân viên |
| `WAITING_STAFF` |                           | Nhân viên trả lời đầu tiên | Khách, nhân viên |
| `IN_PROGRESS`   |                           |                            | Khách, nhân viên |

- Bảng ở `domain/support-ticket.state.ts`. Mỗi thay đổi khóa dòng ticket (`SELECT ... FOR UPDATE`) rồi ghi trạng thái, lịch sử, audit (`support.ticket_opened`, `support.ticket_waiting_staff`, `support.ticket_in_progress`, `support.ticket_resolved`) và outbox trong một transaction. Hai lệnh trên cùng ticket chạy lần lượt, kể cả ở các replica khác nhau.
- Client chỉ gửi id và nội dung. Người gửi, trạng thái, người nhận ticket, lý do đều do server quyết.
- Mọi truy vấn của khách lọc theo `customer_id`. Ticket của người khác trả 404 để không dò được id.
- Không che số điện thoại trong chat hỗ trợ (khác chat khách–thợ): khách có thể cần đưa số cho nhân viên.

## 7. Event (outbox)

| Event                           | Payload (zod ở `packages/shared`)       | Khi nào                                      |
| ------------------------------- | --------------------------------------- | -------------------------------------------- |
| `support.message_created`       | `supportMessageCreatedEventSchema`      | Mọi tin mới, có `senderKind`, `ticketStatus` |
| `support.ticket_status_changed` | `supportTicketStatusChangedEventSchema` | Tạo ticket (`from` null) và mỗi lần đổi      |

Bot chỉ xử lý tin `senderKind = CUSTOMER` khi `ticketStatus = BOT`. Handler phải idempotent (relay giao ít nhất một lần); `postBotMessage` đã chống trả lời hai lần.

## 8. Kiểm thử

- Unit: `domain/support-ticket.state.spec.ts` (bảng trạng thái), `realtime.emitter.spec.ts` (phát vào phòng ticket).
- E2E `test/support-tickets.e2e-spec.ts`:
  - Tạo ticket kèm lịch sử, audit, outbox; gắn lịch hẹn của mình, từ chối lịch hẹn của người khác; zod strict.
  - Bị từ chối: 401 không token, 403 thợ ở mọi route, 403 nhân viên tạo ticket hoặc bấm handoff, 404 khách khác ở mọi route (IDOR), `ticket.watch` của người ngoài.
  - Nhân viên nhận ticket, hai bên nhận tin qua socket; đóng ticket rồi 409; phân trang.
  - Hợp đồng bot: tin bot, gọi lại không trả lời hai lần, chuyển nhân viên, bot im sau khi chuyển, khách yêu cầu nhân viên, nhân viên giành từ bot.

## 9. Câu hỏi mở

1. Push cho khách khi nhân viên trả lời lúc app đóng (qua `notifications`, cần loại thông báo mới).
2. Sự kiện cho hàng đợi nhân viên (phòng `staff` hoặc gửi vào phòng `user` của từng ADMIN). Hiện màn admin tải lại danh sách.
3. Trạng thái đã đọc và số tin chưa đọc cho nút mở chat hỗ trợ (HC-99).
4. Ghi chú nội bộ của nhân viên (HC-78): thêm loại tin chỉ ADMIN thấy.
5. Giới hạn số ticket đang mở của một khách: hiện không giới hạn, chỉ có rate limit chung.

## 10. Kết luận khoản tiền mặt lệch (HC-63/PAY-6)

Chủ dự án duyệt ngày 20/12/2026 cho admin kết luận thay khách khi có căn cứ. Lý do là bắt buộc. Xem [luồng thanh toán](payments.md#sau-khi-khách-báo-chưa-trả) để biết điều kiện về trạng thái lịch, nợ dịch vụ và phiên cổng.

| API admin                                       | Điều kiện và kết quả                                                                                                                                                                                       |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/disputes/:id`                       | Trả `cash: { paymentId, amount, collectedAt, decision }\|null`, kể cả khi khoản lệch gộp vào khiếu nại loại khác. `decision: null` nghĩa là còn chờ.                                                       |
| `POST /admin/disputes/:id/cash-decision`        | Yêu cầu `Idempotency-Key` và body `{ decision: 'PAID'\|'UNPAID', note }`. Khiếu nại phải ở `REVIEWING`. Gửi lại cùng quyết định trả kết quả đã lưu, quyết định ngược trả `409 DISPUTE_INVALID_TRANSITION`. |
| `POST /admin/disputes/:id/resolve` và `/reject` | Trả `409 DISPUTE_CASH_DECISION_REQUIRED` nếu lịch còn khoản tiền mặt chờ xử lý.                                                                                                                            |

Với `CASH_MISMATCH`, lệnh kết luận đóng khiếu nại với `CASH_PAID` hoặc `CASH_UNPAID` và phát `dispute.resolved`. Khi khoản lệch được gộp, khiếu nại gốc giữ `REVIEWING`, tăng phiên bản và ghi lịch sử. Thay đổi tiền, khiếu nại, lịch sử, audit và outbox nằm trong cùng transaction.
