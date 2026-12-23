# Spec: Realtime — Socket.IO gateway + Redis adapter (HC-24)

- Module: realtime · Người phụ trách: Gói 3 · Trạng thái: **Nháp**
- Liên quan: HC-24 (hạn 02/12/2026), chặn HC-59; nền cho HC-44, HC-45, HC-47, HC-87; [ADR-0004](../adr/0004-auth-tokens.md), [ADR-0005](../adr/0005-load-balancing-realtime.md)
- Code: `backend/src/modules/realtime`, `packages/shared/src/realtime.ts`

## 1. Mục tiêu

Một kênh realtime dùng chung cho theo dõi vị trí, chat khách–thợ, chat hỗ trợ và thông báo:

- Chỉ kết nối được khi access token hợp lệ và phiên chưa bị thu hồi.
- Client chỉ nhận sự kiện của những phòng mà server cho vào.
- **Xong khi:** client nối replica A nhận được sự kiện phát từ replica B (`pnpm stack:up`).

## 2. Phạm vi

- **Trong phạm vi:** gateway namespace `/realtime`; Redis adapter; xác thực lúc handshake; phòng `user`, `booking`, `ticket`; hợp đồng kiểm tra quyền vào phòng; service phát sự kiện trong role `api`; test cho 2 replica.
- **Ngoài phạm vi:** xử lý `technician.location.update` (HC-47); chat (HC-45, HC-59); thông báo (HC-44); socket client mobile (HC-87); phát sự kiện từ `worker`; luật quyền thật của `booking` và `support`; màn hình.

## 3. Luồng người dùng

1. Client nối vào `/realtime` với `transports: ['websocket']` và `auth: { token: <access JWT> }`.
2. Server gọi `TokenService.verifyAccessToken` (import qua `identity/index.ts`). Nếu lỗi thì từ chối kết nối. `JwtAuthGuard` và `RolesGuard` toàn cục bỏ qua context không phải HTTP, nên bắt buộc xác thực tại đây. Sau đó server đếm số socket người dùng đang giữ (mọi replica); đã đủ `REALTIME_MAX_SOCKETS_PER_USER` (mặc định 5) thì từ chối với `RATE_LIMITED`.
3. Thành công: server đưa socket vào `user:{userId}`, rồi gửi `realtime.ready`.
4. Muốn theo dõi booking hoặc ticket, client gửi `booking.watch` / `ticket.watch`. Server hỏi hàm kiểm tra quyền, được phép thì mới cho vào phòng.
5. Khi nối lại, server tự cho vào phòng `user`; client phải gửi lại `*.watch`. Sự kiện phát trong lúc mất kết nối không được gửi bù, client tải lại dữ liệu qua REST (HC-87 cần theo quy tắc này).
6. Sau `connect_error`, `socket.io-client` không tự thử lại. Client phải gọi lại `connect()`: gặp `INTERNAL` thì giãn dần khoảng cách giữa các lần thử, gặp `UNAUTHENTICATED` thì làm mới access token trước.
7. Token chỉ được kiểm tra lúc handshake, nên server ngắt socket khi access token của nó hết hạn (đóng transport). Client thấy `io server disconnect` và `socket.io-client` **không** tự nối lại: app phải làm mới access token rồi tự gọi nối, nếu không handshake bị `UNAUTHENTICATED` (HC-87 cần theo quy tắc này).

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API replica A
  participant R as Redis
  participant B as API replica B
  C->>A: handshake /realtime {auth.token}
  A->>R: phiên đã bị thu hồi?
  A-->>C: realtime.ready {servedBy: A}
  C->>A: booking.watch {bookingId}
  A->>A: RoomAccessChecker("booking")
  A-->>C: ack {ok: true}
  B->>R: emit vào booking:{id}
  R-->>A: Redis adapter chuyển tiếp
  A-->>C: sự kiện
```

### Ghi chú triển khai

- `RedisIoAdapter extends IoAdapter`, dùng `@socket.io/redis-adapter`. Hai kết nối pub/sub tạo bằng `duplicate()` từ client `REDIS`, đóng khi app tắt. Server cũng chỉ bật transport `websocket`.
- `@socket.io/redis-adapter` không `await` lệnh publish và subscribe, nên lỗi của các lệnh này phải được bắt và ghi log, nếu không tiến trình API sẽ sập. Kết nối publish giữ giới hạn thử lại của client `REDIS` (không dồn sự kiện trong bộ nhớ khi Redis sập); kết nối subscribe chờ đến khi Redis hoạt động lại. Khi tắt app dùng `disconnect()`, vì `quit()` treo khi Redis đang sập.
- Khi Redis sập: socket đang mở vẫn giữ, sự kiện chỉ tới socket cùng replica và **mất** với replica khác (client không được báo); handshake mới bị từ chối với `INTERNAL`.
- Gắn adapter trong `configureApp` (`bootstrap.ts`) để `main.ts` và e2e dùng chung cấu hình.
- Nginx giới hạn `/socket.io/` theo IP: `limit_req` 10 yêu cầu/giây (burst 30) và `limit_conn` 30 kết nối đồng thời, vượt thì trả 429. Số khá rộng vì nhiều người dùng có thể chung một địa chỉ NAT; giới hạn theo người dùng nằm ở API. Chưa chạy được `nginx -t`, Lead xem lại trước khi gộp. Load test chạy từ một IP (ví dụ HC-68) sẽ chạm giới hạn này.
- Số socket mỗi người dùng đếm bằng `fetchSockets()` của Redis adapter, không có state riêng. Hai điểm cần biết: (1) replica không trả lời (ví dụ vừa chết) làm `fetchSockets` quá hạn sau 5 giây (`requestsTimeout` mặc định của adapter), handshake mới khi đó bị từ chối với `INTERNAL`; (2) kết quả `fetchSockets` kèm `handshake` của các socket đó, trong đó có `auth.token`, và đi qua kênh pub/sub của Redis. Redis là hạ tầng nội bộ, nhưng cần Lead biết. Nếu không muốn, đổi sang bộ đếm trong Redis.
- Thêm dependency: `@nestjs/websockets`, `@nestjs/platform-socket.io` (cùng major với NestJS trong repo), `socket.io`, `@socket.io/redis-adapter`. Dev dependency: `socket.io-client`.

## 4. API (hợp đồng)

### 4.1 Phòng

| Phòng                 | Vào khi         | Ai được vào                                                                        |
| --------------------- | --------------- | ---------------------------------------------------------------------------------- |
| `user:{userId}`       | Kết nối xong    | Chính người đó (mọi thiết bị)                                                      |
| `booking:{bookingId}` | `booking.watch` | Hàm kiểm tra của `booking` quyết định. Đề xuất: khách đặt đơn, KTV được gán, admin |
| `ticket:{ticketId}`   | `ticket.watch`  | Hàm kiểm tra của `support` quyết định. Đề xuất: người tạo ticket, admin            |

### 4.2 Sự kiện

Các mục ghi _(mới)_ chưa có trong `realtime.ts`.

| Hướng           | Sự kiện                  | Request (zod `.strict()`)    | Phản hồi                                  | Lỗi (`code`)                                                 |
| --------------- | ------------------------ | ---------------------------- | ----------------------------------------- | ------------------------------------------------------------ |
| Client → Server | handshake                | `auth.token`                 | `realtime.ready`                          | `UNAUTHENTICATED`, `RATE_LIMITED`, `INTERNAL`                |
| Client → Server | `booking.watch`          | `watchBookingSchema` _(mới)_ | `WatchAck`                                | `VALIDATION_FAILED`, `NOT_FOUND`, `RATE_LIMITED`, `INTERNAL` |
| Client → Server | `ticket.watch` _(mới)_   | `watchTicketSchema` _(mới)_  | `WatchAck`                                | `VALIDATION_FAILED`, `NOT_FOUND`, `RATE_LIMITED`, `INTERNAL` |
| Client → Server | `realtime.ping` _(mới)_  | Không có payload             | `realtime.pong` vào phòng `user` của mình | –                                                            |
| Server → Client | `realtime.ready` _(mới)_ | –                            | `{ servedBy }`                            | –                                                            |
| Server → Client | `realtime.pong` _(mới)_  | –                            | `{ servedBy }` (replica nhận ping)        | –                                                            |

- Lỗi handshake: client nhận `connect_error`, với `error.data = { code, message }`.
- Namespace mặc định `/` từ chối mọi kết nối.
- Một kết nối gửi lại `CONNECT` khi lần trước còn đang xác thực thì bị ngắt (nếu không, Socket.IO tạo thêm một socket cho mỗi lần gửi).
- `realtime.ping` là sự kiện phát tán duy nhất mà client kích hoạt được, nên giới hạn 1 lần mỗi giây cho mỗi người dùng, tính chung mọi replica. Ping vượt giới hạn không được trả lời.
- Mỗi người dùng giữ tối đa `REALTIME_MAX_SOCKETS_PER_USER` socket (mặc định 5), tính chung mọi replica. Socket vượt mức bị từ chối lúc handshake với `RATE_LIMITED`.
- Server ngắt socket khi access token của nó hết hạn (xem mục 3, bước 7).
- `*.watch` giới hạn theo từng socket: tối đa 5 lượt đang xử lý cùng lúc và 20 lượt mỗi 10 giây (cửa sổ cố định). Vượt mức thì ack `{ ok: false, code: 'RATE_LIMITED' }` và không gọi checker. Payload sai cũng được tính.
- Lỗi `*.watch`: trả qua ack. Handler tự parse bằng schema trong `shared` và đổi `AppException` thành `WatchAck`, không dựa vào pipe và filter của HTTP.
- Các `ServerEvent` đã có (`booking.status_changed`, `technician.location`, `notification.created`, `dispatch.offer`) giữ nguyên. HC-24 chỉ cung cấp cách phát.

### 4.3 Bổ sung trong `packages/shared/src/realtime.ts`

```ts
export const Room = {
  user: (id: string) => `user:${id}`,
  booking: (id: string) => `booking:${id}`,
  ticket: (id: string) => `ticket:${id}`,
};

// Chuyển về chữ thường: tên phòng phân biệt hoa thường, UUID trong database thì không
const roomId = z.uuid().toLowerCase();
export const watchBookingSchema = z.object({ bookingId: roomId }).strict();
export const watchTicketSchema = z.object({ ticketId: roomId }).strict();

export type WatchAck = { ok: true } | { ok: false; code: ErrorCode; message: string };

export type RoomKind = 'booking' | 'ticket';
export type RoomAccessChecker = (
  user: { id: string; role: UserRole },
  resourceId: string,
) => Promise<boolean>;
```

Thêm `WATCH_TICKET`, `PING` vào `ClientEvent`; thêm `READY`, `PONG` vào `ServerEvent`.

Sửa luôn comment đầu file: server nằm ở `modules/realtime` (gói 3), không còn là `modules/tracking` (TV4).

### 4.4 API công khai của module (`modules/realtime/index.ts`)

| Export                                                      | Dùng để                                                                                             |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `RealtimeModule`, `RedisIoAdapter`                          | Gắn vào app                                                                                         |
| `RoomAccessRegistry.register(kind, checker)`                | Module chủ đăng ký luật vào phòng                                                                   |
| `RealtimeService.emitToUser / emitToBooking / emitToTicket` | Module khác phát sự kiện                                                                            |
| `RealtimeService.removeFromBooking(userId, bookingId)`      | Đưa mọi socket của người dùng (mọi replica) ra khỏi phòng `booking` khi họ mất quyền, ví dụ đổi KTV |

`booking` và `support` import `realtime` và đăng ký checker trong `onModuleInit`. `realtime` không import ngược hai module này, nên không tạo vòng phụ thuộc.

## 5. Dữ liệu

Không thêm model hay migration. Socket.IO quản lý phòng, Redis adapter chuyển sự kiện giữa các replica; không tự giữ state dùng chung trong bộ nhớ. Giới hạn ping dùng khóa Redis `realtime:ping:{userId}`, sống 1 giây. Danh sách checker là cấu hình trong code, giống nhau ở mọi replica. Giới hạn `*.watch` giữ trong bộ nhớ của từng socket nên không cần chia sẻ giữa replica; giới hạn số socket mỗi người dùng không có state riêng (xem mục 3, Ghi chú triển khai).

## 6. Quy tắc nghiệp vụ & chống bypass

- `userId` và `role` chỉ lấy từ token đã xác thực.
- Client chỉ gửi ID và không tự join phòng được.
- Chưa có checker thì **mặc định từ chối**. Khi `booking` và `support` chưa đăng ký, mọi `*.watch` đều bị từ chối; test dùng checker giả (stub).
- Tài nguyên không tồn tại và không có quyền đều trả `NOT_FOUND`, để không dò được ID.
- Checker bị lỗi: trả `INTERNAL`, không cho vào phòng.
- `realtime` không query bảng của module khác.
- Không kiểm tra được phiên do Redis lỗi: từ chối kết nối (hành vi sẵn có của `verifyAccessToken`).
- Không đếm được số socket của người dùng (adapter lỗi hoặc quá hạn): từ chối kết nối với `INTERNAL`.
- Socket bị ngắt khi access token hết hạn. Thu hồi phiên giữa chừng (đăng xuất, khóa tài khoản) chưa ngắt được socket: xem câu hỏi 4.
- Không ghi token vào log.

## 7. Event

HC-24 không phát và không tiêu thụ event outbox, cũng không đổi trạng thái nghiệp vụ.

Việc về sau: [luong-nghiep-vu.md](luong-nghiep-vu.md) mục 11 giao cho `realtime` nghe `booking.status_changed`, `dispatch.offer_created` / `_expired`, `booking.quote_proposed` / `_decided`. Outbox chạy trong `worker`, nơi không có socket server, nên khi làm cần phát qua Redis (ví dụ `@socket.io/redis-emitter`).

## 8. Kiểm thử

- **Unit:** registry (chưa đăng ký thì từ chối); xác thực handshake (đổi lỗi thành `connect_error`, chặn `CONNECT` lặp); handler `*.watch` (payload sai, bị từ chối, được phép, checker lỗi); giới hạn ping; ngắt socket khi token hết hạn (đồng hồ giả: đúng lúc, đã hết hạn sẵn, socket đã đóng thì không ngắt nữa); giới hạn `*.watch` (đang xử lý, cửa sổ 10 giây, payload sai cũng tính, giải phóng chỗ khi checker lỗi); giới hạn số socket mỗi người dùng (dưới mức, đúng mức, không đếm được) và thứ tự middleware; `RealtimeService` phát đúng phòng, `removeFromBooking`; adapter khi không nối được Redis (publish lỗi không làm sập, vẫn tắt được).
- **E2E** (`backend/test/realtime.e2e-spec.ts`, cần `pnpm infra:up`; test kiểm tra theo `code`). Chưa có ca e2e cho ngắt khi hết hạn, giới hạn số socket và giới hạn `*.watch`; các ca đó mới có unit test:

| Ca                                                           | Kết quả mong đợi                                        |
| ------------------------------------------------------------ | ------------------------------------------------------- |
| Không có token, token sai, token hết hạn, phiên đã đăng xuất | `connect_error` `UNAUTHENTICATED`                       |
| Token hợp lệ                                                 | Nhận `realtime.ready` và sự kiện của chính mình         |
| Phát cho người dùng A                                        | Người dùng B không nhận                                 |
| `*.watch` khi chưa đăng ký checker                           | `NOT_FOUND`                                             |
| Xem booking hoặc ticket của người khác (IDOR)                | `NOT_FOUND`, không nhận sự kiện                         |
| Sai vai trò (checker stub, ví dụ KTV không được gán)         | `NOT_FOUND`                                             |
| Payload thừa field hoặc ID không phải UUID                   | `VALIDATION_FAILED`                                     |
| Đúng quyền                                                   | `ok: true`, nhận sự kiện của phòng                      |
| 2 app instance dùng chung Redis, client nối A, phát từ B     | Client ở A nhận được                                    |
| Nối vào namespace `/`, hoặc dùng long-polling                | `connect_error`                                         |
| Gửi `CONNECT` lặp trên một kết nối                           | Bị ngắt, không có socket nào vào phòng                  |
| ID viết hoa                                                  | `ok: true`, vẫn nhận sự kiện của phòng                  |
| `realtime.ping`                                              | Chỉ socket của người gửi nhận; tối đa 1 `pong` mỗi giây |
| Tắt app khi còn client kết nối, rồi phát thêm sự kiện        | Tắt được, tiến trình không lỗi                          |

- **Kiểm tra trên stack** (tiêu chí "Xong khi"), script `backend/scripts/realtime-cross-replica.ts`:
  1. Đăng ký một tài khoản qua `http://localhost:8080`, mở 2 socket cho tài khoản này.
  2. Mở lại socket thứ hai đến khi `realtime.ready.servedBy` của hai socket khác nhau (giới hạn số lần thử).
  3. Socket thứ hai gửi `realtime.ping`. Đạt khi socket thứ nhất nhận `realtime.pong` có `servedBy` là replica của socket thứ hai.

## 9. Câu hỏi mở

| #   | Câu hỏi                                                                                                                                                                                 | Đề xuất                                                                                                                                                                                                                                                    | Ai chốt       |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 1   | `realtime.ts` có phòng `technician:{technicianId}`, HC-24 không yêu cầu. Giữ hay bỏ?                                                                                                    | Bỏ: `Booking.technicianId` là user ID của KTV nên phòng `user` đã đủ                                                                                                                                                                                       | Lead, gói 2   |
| 2   | Ai được vào phòng `booking`?                                                                                                                                                            | Như mục 4.1; xét thêm thời hạn KTV được xem dữ liệu khách (TEC-4: từ `ASSIGNED` đến 24 giờ sau `COMPLETED`)                                                                                                                                                | Gói 1         |
| 3   | Ai được vào phòng `ticket`?                                                                                                                                                             | Người tạo và `ADMIN` (hiện chỉ có 3 vai trò)                                                                                                                                                                                                               | Gói 3 (HC-59) |
| 4   | Sau khi đã kết nối, token hết hạn hoặc phiên bị thu hồi thì socket vẫn sống                                                                                                             | Trong HC-24: ngắt socket khi access token hết hạn. Ngắt ngay khi đăng xuất hoặc khóa tài khoản: làm ticket riêng vì phải sửa `identity`. Lưu ý: socket của phiên đã bị thu hồi hiện vẫn `*.watch` được phòng mới, vì phiên chỉ được kiểm tra lúc handshake | Lead, gói 4   |
| 5   | Đổi KTV thì socket của KTV cũ vẫn ở trong phòng `booking`                                                                                                                               | Thêm `RealtimeService.removeFromBooking(userId, bookingId)` (dùng `socketsLeave`) để `booking` hoặc `dispatch` gọi                                                                                                                                         | Gói 1, gói 2  |
| 6   | Ticket nào làm phần phát sự kiện từ `worker`?                                                                                                                                           | Ticket đầu tiên cần đến, ví dụ HC-44                                                                                                                                                                                                                       | Gói 3         |
| 7   | Có thêm `realtime.ready`, `realtime.ping`, `realtime.pong` vào hợp đồng để kiểm tra 2 replica?                                                                                          | Có                                                                                                                                                                                                                                                         | Lead          |
| 8   | DoD: transaction/audit/outbox và ảnh so sánh màn hình có áp dụng cho HC-24?                                                                                                             | Không áp dụng: không đổi trạng thái, không có màn hình                                                                                                                                                                                                     | Lead          |
| 9   | Quy trình nhóm yêu cầu ADR khi có module mới hoặc hợp đồng liên module. HC-24 có cần?                                                                                                   | ADR ngắn cho hợp đồng quyền vào phòng, cập nhật sơ đồ trong `system-design.md` (Redis adapter đã có ADR-0005)                                                                                                                                              | Lead          |
| 10  | Chưa giới hạn số socket mỗi người dùng, Nginx chưa giới hạn `/socket.io/` (`limit_req` chỉ áp cho `/api/`), kích thước gói đang để mặc định 1 MB. Giới hạn bao nhiêu?                   | Chốt số socket tối đa mỗi người dùng; thêm `limit_conn` / `limit_req` trong Nginx; giảm `maxHttpBufferSize` sau khi biết cỡ tin nhắn chat                                                                                                                  | Lead, gói 4   |
| 11  | `*.watch` chưa giới hạn tần suất (mặc định của Nest: 1000 lượt xử lý đồng thời mỗi sự kiện trên một socket). Khi checker thật query database, một client có thể làm cạn connection pool | Giới hạn trước khi `booking` / `support` đăng ký checker thật                                                                                                                                                                                              | Gói 1, gói 3  |

### Tình trạng sau khi triển khai (02/12/2026)

Các con số dưới đây là đề xuất của người làm gói 3, **chưa được người chốt xác nhận**. Trạng thái spec vẫn là Nháp.

| #   | Tình trạng                                                                                                                                                                                                                                                                                               |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Chưa đổi. `realtime.ts` vẫn ghi `technician:{technicianId}` là chưa triển khai. Chờ Lead và gói 2.                                                                                                                                                                                                       |
| 2   | Không có code ở HC-24: thuộc gói 1 (checker thật của `booking`).                                                                                                                                                                                                                                         |
| 3   | Không có code ở HC-24: thuộc HC-59.                                                                                                                                                                                                                                                                      |
| 4   | Đã làm nửa đầu: ngắt socket khi access token hết hạn. `verifyAccessToken` giờ trả thêm `exp` (chỉ đổi kiểu, nằm trong `identity` của gói 4, cần họ xem). Chưa làm nửa sau: ngắt ngay khi đăng xuất hoặc khóa tài khoản, và chặn `*.watch` của phiên đã thu hồi. Cần ticket riêng vì phải sửa `identity`. |
| 5   | Đã làm `RealtimeService.removeFromBooking`. `booking` và `dispatch` (gói 1, gói 2) chưa gọi vì chưa có chỗ cần gọi.                                                                                                                                                                                      |
| 6   | Đã làm ở HC-44: `RealtimeEmitter` phát từ `worker` qua Redis, xem [notifications.md](notifications.md).                                                                                                                                                                                                  |
| 7   | Đã có trong hợp đồng và code (`realtime.ready`, `realtime.ping`, `realtime.pong`). Chờ Lead xác nhận.                                                                                                                                                                                                    |
| 8   | Theo đề xuất: không áp dụng. Chờ Lead xác nhận.                                                                                                                                                                                                                                                          |
| 9   | Chưa quyết, bỏ qua ở đợt này.                                                                                                                                                                                                                                                                            |
| 10  | Đã làm: tối đa 5 socket mỗi người dùng; Nginx `limit_req` 10r/s burst 30 và `limit_conn` 30 mỗi IP. `maxHttpBufferSize` giảm còn 16 KB trong HC-45 (tin nhắn chat đi qua REST, xem [booking-chat.md](booking-chat.md)). Nginx chưa chạy `nginx -t`. Chờ Lead và gói 4 xác nhận các con số.               |
| 11  | Đã làm: 5 lượt đang xử lý và 20 lượt mỗi 10 giây cho mỗi socket, trước khi `booking` và `support` đăng ký checker thật. Chờ gói 1 và gói 3 xác nhận.                                                                                                                                                     |
