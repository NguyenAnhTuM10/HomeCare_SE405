# Spec: Job định kỳ tạo nhắc bảo trì theo chu kỳ thiết bị (HC-70)

- Module: profile (thiết bị) · Gói TV1 · Vùng code: `backend/src/modules/profile`, `backend/prisma/schema/profile.prisma`, `packages/shared`
- Làm sau: HC-23 (API thiết bị & nhắc bảo trì `/devices`, `/reminders`)
- Liên quan: `docs/specs/devices.md`, `docs/specs/queue.md`, `docs/specs/notifications.md`
- Trạng thái: Đã triển khai

## 1. Mục tiêu

Worker tự tạo nhắc bảo trì khi thiết bị đến hạn theo chu kỳ của loại thiết bị (`device_types.cycle_days`, ACC-5), thay vì chờ khách tự tạo tay. Job chạy lại nhiều lần hoặc nhiều worker chạy cùng lúc không tạo nhắc trùng, và phát sự kiện để notifications gửi thông báo theo mẫu `device.maintenance_due` (tôn trọng tùy chọn `maintenanceDue`).

## 2. Quy tắc

- Hạn bảo trì = ngày của `lastServicedAt` (nếu có, nếu chưa thì `createdAt`) cộng `cycleDays` của loại thiết bị (tra bằng `resolveDeviceType`, mặc định 180 ngày). Chỉ giữ phần ngày UTC để khớp `@db.Date`.
- Đến hạn khi ngày hạn ≤ hôm nay (UTC).
- Mỗi chu kỳ có khóa idempotent `sourceKey = "auto:<deviceId>:<dueDate YYYY-MM-DD>"`, lưu ở cột unique `maintenance_reminders.source_key` (nullable; nhắc khách tự tạo để null). Chạy lại cùng chu kỳ → `skipDuplicates` không tạo thêm.
- Nếu thiết bị đã có nhắc `PENDING` hoặc `SCHEDULED` thì bỏ qua, không tạo nhắc tự động chồng lên.
- Khi tạo nhắc mới, trong **một transaction**: `MaintenanceReminder` (`title: "Bảo trì <tên thiết bị>"`, `type: "Bảo trì"`, `domain` theo loại, `status: PENDING`, `note` ghi chu kỳ, `sourceKey`) + `ReminderHistory` (`from: null`, `to: PENDING`) + `AuditService.record` action `profile.maintenance_reminder_created` (actor null = hệ thống, metadata gồm thiết bị, hạn, chu kỳ, số ngày quá hạn, `sourceKey`) + `OutboxService.enqueue` type `device.maintenance_due`.
- Payload Outbox `device.maintenance_due` (zod `.strict()`, `deviceMaintenanceDueSchema`): `{ userId, deviceId, deviceName, reminderId, dueDate, cycleDays }`.
- `NotificationsListener` nghe `device.maintenance_due`, parse schema và gọi `send(userId, 'device.maintenance_due', { deviceId, deviceName }, { dedupeKey: "<eventId>:<userId>" })`. Kênh gửi theo quy tắc hiện có: luôn có bản tin trong app, thêm PUSH nếu `maintenanceDue` bật.

## 3. Chạy trong worker

- `MaintenanceReminderService.runDueReminders(now?)` quét thiết bị theo lô 200 (con trỏ `id`), trả `{ scanned, created, skipped }`.
- `MaintenanceReminderScheduler` chạy theo chu kỳ `MAINTENANCE_REMINDER_POLL_MS` (mặc định 3600000 ms = 1 giờ; thêm vào `env.schema.ts`). Scheduler chỉ có trong `ProfileWorkerModule`; `WorkerModule` nạp module này, API replica không chạy job. Mỗi worker tự bảo vệ không chạy chồng lượt; khóa DB bảo vệ giữa nhiều worker.
- `MaintenanceReminderService` cũng được export từ `ProfileModule` để test gọi trực tiếp mà không cần chờ timer.

## 4. Migration

`20261222090000_hc70_reminder_source_key`: thêm cột `source_key` và unique index cho `maintenance_reminders`; backward compatible (cột nullable).

## 5. Kiểm thử

- Unit: `domain/maintenance-schedule.spec.ts` (tính hạn theo `lastServicedAt`/`createdAt`, mốc đến hạn, `sourceKey` ổn định); `notifications.listener.spec.ts` thêm ca `device.maintenance_due`.
- E2E: `backend/test/maintenance-reminder-job.e2e-spec.ts` kiểm thiết bị đến hạn theo chu kỳ từng loại được tạo nhắc, thiết bị chưa đến hạn không tạo, chạy lại không trùng, thiết bị có nhắc đang mở bị bỏ qua, ghi lịch sử + audit + Outbox trong cùng transaction, khách khác không thấy nhắc (IDOR), và nhắc hiện qua `GET /reminders` của chủ thiết bị (401/403 cho người không có quyền).
