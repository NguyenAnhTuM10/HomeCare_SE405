# Spec: thao tác trạng thái và báo cáo công việc của KTV

- Ticket: HC-35 · Module: technician · Phụ thuộc: HC-18, HC-30

## API

- `PUT /api/v1/technician/jobs/:bookingId/status` nhận duy nhất các đích do KTV khởi tạo trong `technicianJobTransitionSchema` (strict). Danh tính KTV luôn lấy từ access token.
- Tự nhận `ASSIGNED` chỉ hợp lệ với offer `PENDING` chưa hết hạn của chính KTV. `EN_ROUTE`, `ARRIVED`, `IN_PROGRESS`, trả việc về `PENDING_DISPATCH`, và báo khách vắng `CANCELLED` đều đi qua `BookingTransitionService`; KTV không gửi `technicianId`, cờ đến tay, điều kiện báo giá hay điều kiện ảnh.
- `ARRIVED` từ KTV được máy chủ đánh dấu `manualArrival` trong metadata. `IN_PROGRESS` chỉ sau `ARRIVED`; CLEANING được bắt đầu không cần báo giá. REPAIR/APPLIANCE bị từ chối cho đến khi có nguồn quyết định báo giá HC-102 để xác thực phía máy chủ.
- `POST /api/v1/technician/jobs/:bookingId/report` chỉ nhận khi booking đang `IN_PROGRESS` và thuộc KTV đăng nhập. Body strict yêu cầu hai object key khác nhau (`beforePhotoKey`, `afterPhotoKey`) thuộc prefix `technician-jobs/{technicianId}/{bookingId}/`; HC-72 sẽ xác minh object có thật trong MinIO.
- Gửi report tạo duy nhất một `JobReport` cho mỗi booking và chuyển sang `WORK_DONE`, không phải `COMPLETED`. UNIQUE bookingId cùng bắt lỗi unique trong transaction biến gửi lặp/đồng thời thành `TECHNICIAN_REPORT_ALREADY_EXISTS`.
- Technician gọi `BookingQueryService.getWorkflowContext(bookingId, tx)` để đọc ngữ cảnh booking qua API công khai của module booking; query mặc định khóa row booking trong transaction. Khi tự nhận offer, technician khóa row hồ sơ KTV trước khi đọc cờ tạm ngưng; event HC-107 cũng cập nhật row này nên hai lệnh được tuần tự hóa. Module technician cập nhật offer đang chờ và chuyển các offer cùng booking còn `PENDING` sang `EXPIRED`, rồi gọi `BookingTransitionService.transition(..., tx)` để đổi trạng thái trong cùng transaction.

## Tính toàn vẹn

Chuyển trạng thái, booking status history, audit log và outbox event dùng cùng transaction qua `BookingTransitionService`. Report và chuyển sang `WORK_DONE` cũng nằm trong transaction đó; nếu điều kiện chuyển hoặc outbox thất bại, report được rollback. Lỗi nghiệp vụ trả qua `AppException`.

## Kiểm thử

- Unit: state machine và schema strict; đến tay thủ công; sửa chữa không bắt đầu khi chưa có quyết định báo giá; report lặp, sai KTV và transaction mapping.
- E2E: vai trò sai, IDOR, chuyển trạng thái không hợp lệ, offer thiếu, báo cáo ở trạng thái `ASSIGNED`, thiếu/đụng object key, report gửi lặp, và xác nhận history/audit/outbox cùng dữ liệu trạng thái.
