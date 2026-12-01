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
2. Server gọi `TokenService.verifyAccessToken` (import qua `identity/index.ts`). Nếu lỗi thì từ chối kết nối. `JwtAuthGuard` và `RolesGuard` toàn cục bỏ qua context không phải HTTP, nên bắt buộc xác thực tại đây.
3. Thành công: server đưa socket vào `user:{userId}`, rồi gửi `realtime.ready`.
4. Muốn theo dõi booking hoặc ticket, client gửi `booking.watch` / `ticket.watch`. Server hỏi hàm kiểm tra quyền, được phép thì mới cho vào phòng.
5. Khi nối lại, server tự cho vào phòng `user`; client phải gửi lại `*.watch`. Sự kiện phát trong lúc mất kết nối không được gửi bù, client tải lại dữ liệu qua REST (HC-87 cần theo quy tắc này).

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
- Gắn adapter trong `configureApp` (`bootstrap.ts`) để `main.ts` và e2e dùng chung cấu hình.
- Nginx đã cấu hình `/socket.io/`, không cần sửa.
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

| Hướng           | Sự kiện                  | Request (zod `.strict()`)    | Phản hồi                                  | Lỗi (`code`)                                 |
| --------------- | ------------------------ | ---------------------------- | ----------------------------------------- | -------------------------------------------- |
| Client → Server | handshake                | `auth.token`                 | `realtime.ready`                          | `UNAUTHENTICATED`, `INTERNAL`                |
| Client → Server | `booking.watch`          | `watchBookingSchema` _(mới)_ | `WatchAck`                                | `VALIDATION_FAILED`, `NOT_FOUND`, `INTERNAL` |
| Client → Server | `ticket.watch` _(mới)_   | `watchTicketSchema` _(mới)_  | `WatchAck`                                | `VALIDATION_FAILED`, `NOT_FOUND`, `INTERNAL` |
| Client → Server | `realtime.ping` _(mới)_  | Không có payload             | `realtime.pong` vào phòng `user` của mình | –                                            |
| Server → Client | `realtime.ready` _(mới)_ | –                            | `{ servedBy }`                            | –                                            |
| Server → Client | `realtime.pong` _(mới)_  | –                            | `{ servedBy }` (replica nhận ping)        | –                                            |

- Lỗi handshake: client nhận `connect_error`, với `error.data = { code, message }`.
- Lỗi `*.watch`: trả qua ack. Handler tự parse bằng schema trong `shared` và đổi `AppException` thành `WatchAck`, không dựa vào pipe và filter của HTTP.
- Các `ServerEvent` đã có (`booking.status_changed`, `technician.location`, `notification.created`, `dispatch.offer`) giữ nguyên. HC-24 chỉ cung cấp cách phát.

### 4.3 Bổ sung trong `packages/shared/src/realtime.ts`

```ts
export const Room = {
  user: (id: string) => `user:${id}`,
  booking: (id: string) => `booking:${id}`,
  ticket: (id: string) => `ticket:${id}`,
};

export const watchBookingSchema = z.object({ bookingId: z.uuid() }).strict();
export const watchTicketSchema = z.object({ ticketId: z.uuid() }).strict();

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

| Export                                                      | Dùng để                           |
| ----------------------------------------------------------- | --------------------------------- |
| `RealtimeModule`, `RedisIoAdapter`                          | Gắn vào app                       |
| `RoomAccessRegistry.register(kind, checker)`                | Module chủ đăng ký luật vào phòng |
| `RealtimeService.emitToUser / emitToBooking / emitToTicket` | Module khác phát sự kiện          |

`booking` và `support` import `realtime` và đăng ký checker trong `onModuleInit`. `realtime` không import ngược hai module này, nên không tạo vòng phụ thuộc.

## 5. Dữ liệu

Không thêm model hay migration. Socket.IO quản lý phòng, Redis adapter chuyển sự kiện giữa các replica; không tự giữ state dùng chung trong bộ nhớ. Danh sách checker là cấu hình trong code, giống nhau ở mọi replica.

## 6. Quy tắc nghiệp vụ & chống bypass

- `userId` và `role` chỉ lấy từ token đã xác thực.
- Client chỉ gửi ID và không tự join phòng được.
- Chưa có checker thì **mặc định từ chối**. Khi `booking` và `support` chưa đăng ký, mọi `*.watch` đều bị từ chối; test dùng checker giả (stub).
- Tài nguyên không tồn tại và không có quyền đều trả `NOT_FOUND`, để không dò được ID.
- Checker bị lỗi: trả `INTERNAL`, không cho vào phòng.
- `realtime` không query bảng của module khác.
- Không kiểm tra được phiên do Redis lỗi: từ chối kết nối (hành vi sẵn có của `verifyAccessToken`).
- Không ghi token vào log.

## 7. Event

HC-24 không phát và không tiêu thụ event outbox, cũng không đổi trạng thái nghiệp vụ.

Việc về sau: [luong-nghiep-vu.md](luong-nghiep-vu.md) mục 11 giao cho `realtime` nghe `booking.status_changed`, `dispatch.offer_created` / `_expired`, `booking.quote_proposed` / `_decided`. Outbox chạy trong `worker`, nơi không có socket server, nên khi làm cần phát qua Redis (ví dụ `@socket.io/redis-emitter`).

## 8. Kiểm thử

- **Unit:** registry (chưa đăng ký thì từ chối); xác thực handshake (đổi lỗi thành `connect_error`); handler `*.watch` (payload sai, bị từ chối, được phép, checker lỗi); `RealtimeService` phát đúng phòng.
- **E2E** (`backend/test/realtime.e2e-spec.ts`, cần `pnpm infra:up`; test kiểm tra theo `code`):

| Ca                                                           | Kết quả mong đợi                                |
| ------------------------------------------------------------ | ----------------------------------------------- |
| Không có token, token sai, token hết hạn, phiên đã đăng xuất | `connect_error` `UNAUTHENTICATED`               |
| Token hợp lệ                                                 | Nhận `realtime.ready` và sự kiện của chính mình |
| Phát cho người dùng A                                        | Người dùng B không nhận                         |
| `*.watch` khi chưa đăng ký checker                           | `NOT_FOUND`                                     |
| Xem booking hoặc ticket của người khác (IDOR)                | `NOT_FOUND`, không nhận sự kiện                 |
| Sai vai trò (checker stub, ví dụ KTV không được gán)         | `NOT_FOUND`                                     |
| Payload thừa field hoặc ID không phải UUID                   | `VALIDATION_FAILED`                             |
| Đúng quyền                                                   | `ok: true`, nhận sự kiện của phòng              |
| 2 app instance dùng chung Redis, client nối A, phát từ B     | Client ở A nhận được                            |

- **Kiểm tra trên stack** (tiêu chí "Xong khi"), script `backend/scripts/realtime-cross-replica.ts`:
  1. Đăng ký một tài khoản qua `http://localhost:8080`, mở 2 socket cho tài khoản này.
  2. Mở lại socket thứ hai đến khi `realtime.ready.servedBy` của hai socket khác nhau (giới hạn số lần thử).
  3. Socket thứ hai gửi `realtime.ping`. Đạt khi socket thứ nhất nhận `realtime.pong` có `servedBy` là replica của socket thứ hai.

## 9. Câu hỏi mở

| #   | Câu hỏi                                                                                        | Đề xuất                                                                                                                                 | Ai chốt       |
| --- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 1   | `realtime.ts` có phòng `technician:{technicianId}`, HC-24 không yêu cầu. Giữ hay bỏ?           | Bỏ: `Booking.technicianId` là user ID của KTV nên phòng `user` đã đủ                                                                    | Lead, gói 2   |
| 2   | Ai được vào phòng `booking`?                                                                   | Như mục 4.1; xét thêm thời hạn KTV được xem dữ liệu khách (TEC-4: từ `ASSIGNED` đến 24 giờ sau `COMPLETED`)                             | Gói 1         |
| 3   | Ai được vào phòng `ticket`?                                                                    | Người tạo và `ADMIN` (hiện chỉ có 3 vai trò)                                                                                            | Gói 3 (HC-59) |
| 4   | Sau khi đã kết nối, token hết hạn hoặc phiên bị thu hồi thì socket vẫn sống                    | Trong HC-24: ngắt socket khi access token hết hạn. Ngắt ngay khi đăng xuất hoặc khóa tài khoản: làm ticket riêng vì phải sửa `identity` | Lead, gói 4   |
| 5   | Đổi KTV thì socket của KTV cũ vẫn ở trong phòng `booking`                                      | Thêm `RealtimeService.removeFromBooking(userId, bookingId)` (dùng `socketsLeave`) để `booking` hoặc `dispatch` gọi                      | Gói 1, gói 2  |
| 6   | Ticket nào làm phần phát sự kiện từ `worker`?                                                  | Ticket đầu tiên cần đến, ví dụ HC-44                                                                                                    | Gói 3         |
| 7   | Có thêm `realtime.ready`, `realtime.ping`, `realtime.pong` vào hợp đồng để kiểm tra 2 replica? | Có                                                                                                                                      | Lead          |
| 8   | DoD: transaction/audit/outbox và ảnh so sánh màn hình có áp dụng cho HC-24?                    | Không áp dụng: không đổi trạng thái, không có màn hình                                                                                  | Lead          |
| 9   | Quy trình nhóm yêu cầu ADR khi có module mới hoặc hợp đồng liên module. HC-24 có cần?          | ADR ngắn cho hợp đồng quyền vào phòng, cập nhật sơ đồ trong `system-design.md` (Redis adapter đã có ADR-0005)                           | Lead          |
