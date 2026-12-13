# Spec: Thiết bị & nhắc bảo trì (/devices, /reminders) — HC-23

- Module: profile (gói 4) · Người phụ trách: TV1 · Trạng thái: **Đã xong API + màn app** (2026-12-14)
- Liên quan: HC-21 (hồ sơ, địa chỉ), ACC-5 (sức khỏe thiết bị do server tính), HC-43 (gợi ý dùng `DeviceFact`), HC-41 (seed lịch sử)
- Code: `backend/src/modules/profile`, `packages/shared/src/profile.ts`, `backend/prisma/schema/profile.prisma`,
  `backend/test/profile-devices.e2e-spec.ts`, `mobile/src/features/customer/devices`

## 1. Mục tiêu

- Khách quản lý thiết bị trong nhà và nhắc bảo trì bằng API thật thay cho mock.
- **Sức khỏe thiết bị do server tính** từ lần bảo trì gần nhất và chu kỳ của loại thiết bị (ACC-5); khách không
  gửi được `health`, `status` hay `energy`.
- Nhắc đã hoàn tất **không bao giờ** hiện “quá hạn” (lỗi mock kiểm thử 22/11).
- Response giữ đúng dạng mock (`health`, `tone`, `nextService`, `lastService`, `warranty`, `isOverdue`, …) để app
  dùng lại component của prototype.

## 2. Phạm vi

|                   |                                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Trong phạm vi** | CRUD thiết bị (GET/POST/PUT), CRUD nhắc (GET/POST/PATCH), bảng chu kỳ theo loại, lịch sử bảo trì, lịch sử trạng thái |
| **Ngoài phạm vi** | Màn hình app (HC-32/HC-98), đăng ký thiết bị bằng tem QR (HC-50/HC-55), job cron nhắc tự động (HC-70), xoá thiết bị  |

## 3. Màn app

- Route stack `mobile/src/app/(app)/devices.tsx` → `mobile/src/features/customer/devices/index.tsx`, mở từ nút “Xem thiết bị”
  ở Tổng quan. Màn nằm ngoài thanh tab để giữ đúng 5 tab như prototype.
- Có danh sách thiết bị, lọc theo phòng/tìm kiếm, thẻ sức khỏe, thêm/sửa thiết bị, tạo nhắc, hoàn tất nhắc và
  chuyển sang Booking. Form dùng bottom sheet, ngày nhập `YYYY-MM-DD` theo hợp đồng API.
- Ảnh so sánh: `docs/screenshots/hc23-devices.png`, `hc23-reminders.png`, `hc23-add-device.png` cạnh
  `docs/screenshots/prototype-appliance.png`, `prototype-appliance-reminders.png`.

## 4. Luồng người dùng

1. Khách mở màn Thiết bị → `GET /devices`, `GET /reminders` song song.
2. Thêm thiết bị → `POST /devices` (tên, loại, hãng, phòng, bảo hành tuỳ chọn). Server chuẩn hoá loại, tra chu kỳ,
   tính sức khỏe (thiết bị mới = 100) và trả object cùng dạng mock.
3. Sửa thông tin → `PUT /devices/:id`; đổi loại thì server tính lại chu kỳ và sức khỏe.
4. Tạo nhắc → `POST /reminders` (gắn `deviceId` của chính mình, `domain`, `dueDate`).
5. Đặt lịch từ nhắc → `PATCH /reminders/:id {status: "scheduled", bookingId}`. Dữ liệu nhắc được giữ nguyên,
   `bookingId` được lưu để mở lại lịch.
6. Hoàn tất → `PATCH /reminders/:id {status: "done"}`: ghi lịch sử bảo trì, cập nhật `Device.lastServicedAt`,
   tính lại sức khỏe trong **cùng transaction**.

## 5. API (hợp đồng)

| Method | Path                    | Vai trò  | Request (zod schema)   | Response           | Lỗi (`code`)                                                                                                    |
| ------ | ----------------------- | -------- | ---------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/devices`       | CUSTOMER | –                      | `DeviceView[]`     | `FORBIDDEN`, `UNAUTHENTICATED`                                                                                  |
| POST   | `/api/v1/devices`       | CUSTOMER | `deviceInputSchema`    | `DeviceView` 201   | `VALIDATION_FAILED`                                                                                             |
| PUT    | `/api/v1/devices/:id`   | CUSTOMER | `deviceUpdateSchema`   | `DeviceView`       | `NOT_FOUND` (IDOR), `VALIDATION_FAILED`                                                                         |
| GET    | `/api/v1/reminders`     | CUSTOMER | –                      | `ReminderView[]`   | `FORBIDDEN`, `UNAUTHENTICATED`                                                                                  |
| POST   | `/api/v1/reminders`     | CUSTOMER | `reminderCreateSchema` | `ReminderView` 201 | `NOT_FOUND` (thiết bị người khác), `VALIDATION_FAILED`                                                          |
| PATCH  | `/api/v1/reminders/:id` | CUSTOMER | `reminderUpdateSchema` | `ReminderView`     | `NOT_FOUND` (IDOR), `PROFILE_REMINDER_STATUS_INVALID`, `PROFILE_REMINDER_BOOKING_REQUIRED`, `VALIDATION_FAILED` |

- `deviceInputSchema`: `name`, `type`, `brand`, `room`, `warrantyUntil?` (YYYY-MM-DD), `.strict()`.
  Không có `health`/`status`/`energy`/`userId`; gửi thêm → 400.
- `reminderCreateSchema`: `deviceId?`, `title`, `type?` (mặc định “Bảo trì”), `domain`, `dueDate` (YYYY-MM-DD), `note?`, `.strict()`.
- `reminderUpdateSchema`: `status` chỉ nhận `scheduled | done`; `scheduled` bắt buộc `bookingId`.
- `isOverdue` do server tính: `DONE`/`SCHEDULED` luôn `false`, chỉ `PENDING` quá hạn mới `true`.

## 6. Dữ liệu

`backend/prisma/schema/profile.prisma` (migration `20261213161907_profile_devices_recommendation`, tương thích ngược):

| Bảng                    | Nội dung                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------- |
| `device_types`          | `type` (PK), `domain`, `cycle_days`, `service_code` — chu kỳ bảo trì theo loại (ACC-5)  |
| `devices`               | thêm `last_serviced_at`; `health_score` vẫn giữ để đọc nhanh, luôn được server tính lại |
| `device_maintenances`   | lịch sử bảo trì append-only (thiết bị, khách, thời điểm, reminder/booking, ghi chú)     |
| `maintenance_reminders` | thêm `type`, `completed_at`; trạng thái `PENDING/SCHEDULED/DONE`                        |
| `reminder_history`      | lịch sử đổi trạng thái append-only (from, to, bookingId, ghi chú)                       |

Công thức sức khỏe (`domain/device-health.ts`):

```
baseline = lastServicedAt ?? createdAt
score = clamp(round(100 - (daysSince / cycleDays) * 55), 20, 100)
nextServiceAt = baseline + cycleDays ngày
```

Thiết bị mất tối đa 55 điểm trong một chu kỳ, sàn 20 điểm. `tone`: <50 rose, <70 amber, <85 sky, còn lại emerald.
Loại không có trong bảng tra dùng mặc định 180 ngày, domain `APPLIANCE`.

## 7. Quy tắc nghiệp vụ & chống bypass

- **Server là nguồn sự thật:** client không gửi được điểm sức khỏe, trạng thái hiển thị, tông màu hay chủ sở hữu.
- **IDOR:** mọi truy vấn thiết bị/nhắc đều kèm `userId` từ JWT; id của người khác trả 404 (không xác nhận tồn tại).
- **Vai trò:** chỉ `CUSTOMER`; KTV/admin nhận 403.
- **Trạng thái nhắc:** `PENDING → SCHEDULED` (cần bookingId) hoặc `PENDING/SCHEDULED → DONE`; `DONE` là cuối.
- **BookingId phải thuộc khách:** khi PATCH gửi `bookingId`, server gọi `BookingQueryService.isOwnedByCustomer`; booking
  của người khác trả 404. Hai module dùng `forwardRef` vì booking đã import profile cho port địa chỉ.
- **Transaction:** tạo/sửa thiết bị, tạo nhắc, đổi trạng thái nhắc chạy trong `prisma.$transaction` cùng history,
  `AuditService.record(..., tx)` và `OutboxService.enqueue(tx, ...)`.
- **Chuẩn hoá loại:** “tủ lạnh” khớp Tủ lạnh trước “lạnh”, nên seed “Tủ lạnh Samsung” không bị nhận thành máy lạnh.

## 8. Event

| Outbox type                           | Aggregate | Payload chính                                           |
| ------------------------------------- | --------- | ------------------------------------------------------- |
| `profile.device_created`              | device    | `{ userId, deviceId, type }`                            |
| `profile.device_updated`              | device    | `{ userId, deviceId }`                                  |
| `profile.reminder_created`            | reminder  | `{ userId, reminderId, deviceId, dueDate }`             |
| `profile.reminder_status_changed`     | reminder  | `{ userId, reminderId, deviceId, from, to, bookingId }` |
| `profile.device_maintenance_recorded` | device    | `{ userId, deviceId, reminderId, performedAt }`         |

Audit action tương ứng: `profile.device_created`, `profile.device_updated`, `profile.reminder_created`,
`profile.reminder_status_changed`.

## 9. Kiểm thử

- **Unit (11):** `domain/device-health.spec.ts` (5: công thức, sàn 20, quá hạn, chu kỳ mặc định);
  `domain/reminder.policy.spec.ts` (6: DONE không quá hạn, bảng chuyển trạng thái, bắt buộc bookingId).
- **E2E (7), `backend/test/profile-devices.e2e-spec.ts`:** 401/403; strict chặn `health/status/energy`; chuẩn hoá
  “Tủ lạnh Samsung”; IDOR đọc/sửa thiết bị và tạo nhắc với thiết bị người khác trả 404; PATCH DONE ghi history +
  audit + outbox + maintenance + tính lại sức khỏe; DONE lần hai trả 409; SCHEDULED cần bookingId; gắn booking của
  khách khác trả 404; query/body lạ trả 400.
- **Seed:** 4 thiết bị của khách mẫu có `lastServicedAt` thật (không còn `healthScore` nhập tay), một nhắc `DONE`
  có hạn ở quá khứ để kiểm tra `isOverdue = false`.

## 10. Câu hỏi mở

1. Khi booking hoàn tất (`booking.status_changed` → `COMPLETED`) có tự ghi `device_maintenances` không? Hiện luồng
   đánh dấu nhắc DONE làm việc này; cần nối event ở HC-70 để không phụ thuộc thao tác tay.
2. Có cần endpoint xoá thiết bị (kèm quy tắc với booking đang chạy) không?
3. Có cần chu kỳ riêng theo hãng/model thay vì chỉ theo loại không?
