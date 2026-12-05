# Spec: danh sách kỹ thuật viên và năng lực lịch trống

- Ticket: HC-31 · Module: catalog + booking · Phụ thuộc: HC-17, HC-18, HC-30, HC-107

## API

- `GET /api/v1/technicians?skill=...&area=...&limit=...` trả thông tin hiển thị công khai, không có email/điện thoại. `skill` và `area` tùy chọn; `limit` mặc định 25, tối đa 50. Payload và query dùng Zod `.strict()`.
- `GET /api/v1/technician-availability?serviceId=...&area=...&scheduledStart=...` (CUSTOMER) tính `scheduledEnd` theo thời lượng dịch vụ. Kết quả có `capacity`, `available`, kỹ thuật viên phù hợp và tên các KTV đã bận để giao diện giữ nguyên bố cục prototype.
- Giờ bắt đầu phải cách hiện tại ít nhất 2 giờ và không quá 30 ngày; vi phạm trả `BOOKING_SLOT_WINDOW_INVALID`.

## Quy tắc năng lực và cạnh tranh

- KTV đủ năng lực khi tài khoản đang hoạt động, không bị tạm ngưng nhận việc, có kỹ năng dịch vụ và khu vực phục vụ khớp địa chỉ.
- `capacity` là số KTV đủ năng lực không có booking trạng thái `ASSIGNED`, `EN_ROUTE`, `ARRIVED`, `IN_PROGRESS` hoặc `WORK_DONE` giao với khoảng `[scheduledStart, scheduledEnd)`.
- `BookingAvailabilityService.assertCapacity()` là guard cho luồng tạo booking; hết năng lực trả `TECHNICIAN_AVAILABILITY_NONE`. Không tin kết quả kiểm tra cũ từ client. Repo hiện chưa có `POST /bookings`; khi luồng tạo được bổ sung, phải gọi guard ngay trong service tạo booking trước khi ghi dữ liệu. HC-31 không coi lần GET availability ở client là đặt chỗ.
- Migration HC-31 thêm exclusion constraint PostgreSQL dùng `btree_gist`; hai booking đang gán cùng KTV không thể giao nhau. Nếu hai request đồng thời tranh cùng lịch, một request nhận `BOOKING_TECHNICIAN_UNAVAILABLE`.
- `/technicians` đọc hồ sơ qua public API của module technician; booking đọc booking qua repository sở hữu bảng. Không query bảng thuộc module khác.

## Kiểm thử

- Unit: lọc kỹ năng/khu vực/tạm ngưng; capacity và giới hạn thời gian; capacity hết bị từ chối.
- E2E: sai vai trò và query strict bị từ chối; danh sách không lộ liên hệ; capacity bỏ booking trùng và thợ tạm ngưng; hai lệnh gán đồng thời cùng KTV chỉ có một lệnh thành công.
