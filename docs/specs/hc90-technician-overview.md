# HC-90 · Tổng quan và hồ sơ thợ

Hai API dưới `/api/v1/technician` yêu cầu vai trò `TECHNICIAN`. ID lấy từ phiên. Thiếu hồ sơ trả 404, sai vai trò trả 403.

- `GET /me` trả thông tin liên hệ, mã TECH, khu vực, kinh nghiệm, điểm và trạng thái nhận việc. Đếm lịch đang xử lý từ ASSIGNED đến WORK_DONE, số COMPLETED toàn thời gian và các lịch đang xử lý bắt đầu trong ngày Việt Nam, tăng dần theo giờ. Không đưa đề nghị chưa nhận vào lịch. Thu nhập dự kiến hiển thị dấu gạch ngang đến M2.
- `PATCH /me/online` chỉ nhận `{ "isOnline": true }` hoặc `false` ở cùng trường. Khóa dòng hồ sơ, ghi trạng thái, lịch sử, audit và outbox `technician.online.changed` trong cùng transaction. Gửi lại cùng giá trị không sinh sự kiện.
- Khi tắt, thợ vẫn xử lý lịch đã giao. Đề nghị cũ bị ẩn và không thể nhận đến khi bật lại nếu còn hạn. Bật nhận việc không gỡ đình chỉ do công nợ.
- HC-51 phải lọc `isOnline && !dispatchSuspended` trước khi gửi. Trigger PostgreSQL kiểm tra lại khi ghi offer PENDING để chặn tranh chấp với lúc tắt. Nếu gặp lỗi ràng buộc 23514, worker cần chọn lại ứng viên.

Tham chiếu giao diện là DashboardView và ProfileView trong `legacy/web/src/features/technician/TechnicianApp.jsx`. Nút Công việc mở tab hiện có, không cần route chi tiết của HC-34.
