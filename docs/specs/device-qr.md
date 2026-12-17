# Spec: Tem QR thiết bị, gắn booking với thiết bị — HC-50

- Module: profile (thiết bị) + booking (gắn lịch) · Người phụ trách: TV1 · Trạng thái: **Đã xong API + test** (17/12/2026)
- Liên quan: HC-23 ([devices.md](devices.md)), HC-33 (booking), HC-55 (màn quét QR trên app), ACC-4 (rà soát 23/11)
- Code: `backend/src/modules/profile`, `backend/src/modules/booking/client/owned-device.port.ts`,
  `packages/shared/src/profile.ts`, `backend/prisma/schema/profile.prisma`,
  `backend/prisma/migrations/20261217010000_hc50_device_qr`, `backend/test/profile-device-qr.e2e-spec.ts`

## 1. Mục tiêu

- Mỗi thiết bị có **token QR ngẫu nhiên** (192-bit base64url), **không dùng id thiết bị**; kèm `model` và `serial`
  để in tem.
- Quét tem đổi token ra thiết bị + **lịch sử chăm sóc lấy theo đúng thiết bị**.
- **IDOR:** chủ máy xem được thiết bị của mình; KTV chỉ xem khi đang có job với khách đó; người khác nhận 404.
- **ACC-4:** KTV chỉ đăng ký hoặc sửa thiết bị khi booking với khách đó đang `ARRIVED` / `IN_PROGRESS`; mọi thay đổi
  ghi audit + outbox trong cùng transaction.
- Booking gắn được với thiết bị (`Booking.deviceId`), chỉ với thiết bị của chính khách.

## 2. API (hợp đồng)

| Method | Path                             | Vai trò              | Request (zod `.strict()`)      | Response                  | Lỗi (`code`)                                                                                      |
| ------ | -------------------------------- | -------------------- | ------------------------------ | ------------------------- | ------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/devices/qr/:qrToken`    | CUSTOMER, TECHNICIAN | –                              | `DeviceQrLookupView`      | `NOT_FOUND` (IDOR/không tồn tại), `UNAUTHENTICATED`                                               |
| GET    | `/api/v1/devices/:id/history`    | CUSTOMER, TECHNICIAN | –                              | `DeviceMaintenanceView[]` | `NOT_FOUND` (IDOR), `VALIDATION_FAILED`                                                           |
| POST   | `/api/v1/technician/devices`     | TECHNICIAN           | `technicianDeviceCreateSchema` | `DeviceView` 201          | `NOT_FOUND` (lịch người khác), `DEVICE_BOOKING_STATE_INVALID` (409), `VALIDATION_FAILED`          |
| PUT    | `/api/v1/technician/devices/:id` | TECHNICIAN           | `technicianDeviceUpdateSchema` | `DeviceView`              | `NOT_FOUND` (lịch/thiết bị người khác), `DEVICE_BOOKING_STATE_INVALID` (409), `VALIDATION_FAILED` |

- `deviceInputSchema` thêm `model?`, `serial?`; `deviceUpdateSchema` kế thừa. Client **không** gửi được `qrToken`
  (field lạ → 400), server tự sinh token.
- `deviceView` thêm `model: string | null`, `serial: string | null`, `qrToken: string`.
- `technicianDeviceCreateSchema = deviceInputSchema + { bookingId }`; `technicianDeviceUpdateSchema =
deviceUpdateSchema + { bookingId }`.
- `createBookingRequestSchema` thêm `deviceId?`; thiết bị không thuộc khách → 404.

## 3. Dữ liệu (migration expand)

`backend/prisma/migrations/20261217010000_hc50_device_qr`:

- `devices`: thêm `model`, `serial`, `qr_token` (backfill UUID v4 ngẫu nhiên cho dòng cũ) + unique index
  `devices_qr_token_key`, default `replace(gen_random_uuid()::text, '-', '')`.
- `bookings.device_id` (có từ HC-18) thêm khóa ngoại `bookings_device_id_fkey` → `devices(id) ON DELETE SET NULL`;
  dữ liệu mồ côi được đặt `NULL` trước khi thêm ràng buộc.

## 4. Quy tắc nghiệp vụ & chống bypass

- **Token QR:** `randomBytes(24).toString('base64url')`; không bằng id, không suy ra từ id. Chỉ chủ máy thấy trong
  `GET /devices`; API không nhận token từ client khi tạo/sửa.
- **Quyền xem:** khách chỉ thấy thiết bị có `userId = mình`; KTV chỉ thấy khi có booking của chính mình với khách đó ở
  trạng thái `ASSIGNED/EN_ROUTE/ARRIVED/IN_PROGRESS/WORK_DONE`. Sai quyền trả 404 như không tồn tại.
- **ACC-4:** `getWorkflowContext` khóa booking; phải đúng `technicianId` (sai → 404) và trạng thái chỉ `ARRIVED` /
  `IN_PROGRESS` (khác → 409 `DEVICE_BOOKING_STATE_INVALID`). KTV sửa thiết bị phải là thiết bị của khách trong lịch.
- **Transaction:** tạo/sửa thiết bị (bởi khách hay KTV) + gắn `Booking.deviceId` + audit + outbox trong một
  `prisma.$transaction`.
- **Booking gắn thiết bị:** `BookingCommandService` xác nhận sở hữu qua `OWNED_DEVICE_PORT` (profile), booking module
  không đọc bảng `devices` (quy tắc 1).

## 5. Event & audit

| Outbox type              | Aggregate | Payload chính                                      |
| ------------------------ | --------- | -------------------------------------------------- |
| `profile.device_created` | device    | `{ userId, deviceId, type, actorId?, bookingId? }` |
| `profile.device_updated` | device    | `{ userId, deviceId, actorId?, bookingId? }`       |
| `booking.device_linked`  | booking   | `{ bookingId, technicianId, deviceId }`            |

Audit: `profile.device_created` / `profile.device_updated` (có `actorId`, `actorRole`, `bookingId` khi KTV thao tác),
`booking.device_linked` khi gắn thiết bị vào lịch.

## 6. Kiểm thử

- **Unit:** `packages/shared` schema strict; `backend/test/profile-device-qr.e2e-spec.ts` (5 ca): 401/403; token QR ngẫu
  nhiên khác id; chặn client gửi `qrToken`; IDOR quét tem/history của người khác → 404; KTV không có job/job đã xong →
  404; lịch sử chăm sóc lọc đúng theo thiết bị; KTV chỉ đăng ký/sửa khi lịch của mình `ARRIVED`/`IN_PROGRESS`, sai
  trạng thái 409, lịch/thiết bị người khác 404, audit + outbox + `Booking.deviceId`.
- **Booking e2e:** `booking.e2e-spec.ts` thêm ca gắn `deviceId` của chính khách (201) và thiết bị người khác (404).
- **Màn app quét QR:** thuộc HC-55 (không có màn mới trong HC-50).
- **Đã chạy (17/12/2026):** `pnpm test:e2e` — 25 bộ, 301 ca qua (gồm `profile-device-qr` và `booking`).
