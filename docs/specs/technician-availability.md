# Spec: danh sách kỹ thuật viên và năng lực lịch trống

- Ticket: HC-31 · Module: technician (gói 2) · Phụ thuộc: HC-17, HC-18, HC-30, HC-107

## API

- `GET /api/v1/technicians?skill=...&area=...&limit=...` và `GET /api/v1/technician-availability?serviceId=...&area=...&scheduledStart=...` được phục vụ bởi module `technician`. Danh sách thợ trả dữ liệu công khai, không có email/điện thoại; cả hai route yêu cầu vai trò CUSTOMER hoặc ADMIN (availability chỉ CUSTOMER). Query/payload dùng Zod `.strict()`.
- Availability tính `scheduledEnd` theo thời lượng dịch vụ qua `CatalogService`. Giờ bắt đầu phải cách hiện tại ít nhất 2 giờ và không quá 30 ngày; vi phạm trả `BOOKING_TIME_INVALID`.

## Quy tắc năng lực và cạnh tranh

- KTV đủ năng lực khi tài khoản đang hoạt động, không bị tạm ngưng nhận việc, có kỹ năng dịch vụ và khu vực phục vụ khớp địa chỉ.
- `capacity` là số KTV đủ năng lực không có booking trạng thái `ASSIGNED`, `EN_ROUTE`, `ARRIVED`, `IN_PROGRESS` hoặc `WORK_DONE` giao với khoảng `[scheduledStart, scheduledEnd)`. Dữ liệu lịch bận lấy qua `BookingQueryService.findTechnicianIdsWithOverlappingBookings(...)` từ `modules/booking/index.ts`; module technician không truy vấn bảng booking.
- Response availability chỉ công khai thông tin khung giờ cùng `capacity` và `available`; không trả ID hoặc tên KTV đủ điều kiện/đang bận.
- `GET /technician-availability` chỉ là phép đọc, không giữ lịch. `BookingCommandService` phải gọi `TechnicianAvailabilityService.assertCapacity()` trước khi tạo booking để từ chối khi năng lực bằng 0, không tin kết quả GET cũ. Guard được cung cấp ở HC-31; phần gọi từ luồng tạo booking thuộc module booking. Constraint PostgreSQL chống hai booking giao nhau và migration cũng thuộc chủ module booking.

## Kiểm thử

- Unit: lọc kỹ năng/khu vực/tạm ngưng; capacity và giới hạn thời gian; capacity hết bị từ chối.
- E2E: thiếu token → 401; sai vai trò → 403; query strict sai → 400; danh sách không lộ liên hệ; capacity bỏ booking trùng và thợ tạm ngưng; khung giờ hết năng lực trả `available: false`.
