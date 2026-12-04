# Spec: API công việc kỹ thuật viên

- Module: technician · Người phụ trách: TV4 · Trạng thái: Đang triển khai
- Liên quan: HC-24, HC-30, HC-44; phụ thuộc HC-18 (booking state machine) và HC-107 (sổ tạm ngưng điều phối)

## Mục tiêu và API

`GET /api/v1/technician/jobs?status=...` trả offer còn hạn và booking được gán trực tiếp cho kỹ thuật viên đang đăng nhập. ID lấy duy nhất từ access token. Vai trò CUSTOMER/ADMIN bị chặn. Bộ lọc booking theo hợp đồng HC-18: `ASSIGNED`, `EN_ROUTE`, `ARRIVED`, `IN_PROGRESS`, `WORK_DONE`, `COMPLETED`, `CANCELLED`.

| Method | Path                      | Vai trò    | Query                                | Response          | Lỗi         |
| ------ | ------------------------- | ---------- | ------------------------------------ | ----------------- | ----------- |
| GET    | `/api/v1/technician/jobs` | TECHNICIAN | `technicianJobsQuerySchema` (strict) | `TechnicianJob[]` | 401/403/404 |

## Quy tắc dữ liệu

- Offer chỉ có quận/phường và khoảng cách (hiện khoảng cách là `null` đến khi HC-31 cung cấp tọa độ hồ sơ KTV); không có tên khách, số nhà, email hay điện thoại.
- Booking đã gán chỉ truy vấn theo `technicianId` từ token. Tên và địa chỉ đầy đủ được trả từ ASSIGNED qua `WORK_DONE` đến hết 24 giờ sau `COMPLETED`; sau đó và với `CANCELLED` chỉ còn quận/phường. Không bao giờ trả số điện thoại/email.
- `technician.dispatch_suspended` và `technician.dispatch_resumed` mang `technicianId`, `version` tăng đơn điệu từ sổ cái và `reason` tùy chọn; chúng cập nhật projection `dispatchSuspended`; không đổi `User.status`, nên tài khoản vẫn đăng nhập được. Event trùng/cũ bị bỏ qua, event chưa có profile được retry. History, audit và outbox nằm trong cùng transaction.
- Chuyển trạng thái booking và lịch sử thuộc HC-18, không được thực hiện trong module này.

## Kiểm thử / phụ thuộc

- Unit: quyền riêng tư offer/assigned/quá 24 giờ; địa chỉ không cho phép lộ contact fields.
- E2E: thiếu token → 401; sai vai trò → 403; chỉ booking có technicianId khớp token được trả.
- Tích hợp với HC-18 giả định trạng thái mới đã được migrate; regenerate Prisma Client sau khi schema HC-18 được merge. HC-31 và HC-107 cần merge để có khoảng cách chính xác và luồng tạm ngưng đầy đủ. Tracking GPS, thông báo push/in-app và UI app không nằm trong thay đổi này.
