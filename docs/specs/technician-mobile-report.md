# HC-54 · Báo cáo hoàn thành trên điện thoại

Tab Báo cáo tải công việc IN_PROGRESS của thợ đăng nhập. Chọn một việc, chụp trước và sau bằng camera trong app, xem và chụp lại nếu cần. Không truy cập thư viện. Đánh dấu đủ ba mục kiểm tra để gửi. Màn Công việc và Báo cáo dùng chung các dấu tích theo từng ca trong phiên. Khi gửi báo cáo hoặc kết thúc kiểm tra sau khi khách từ chối báo giá, app gửi checkedItems gồm scope, result và cleanup. Server trả HTTP 400 với mã TECHNICIAN_CHECKLIST_INCOMPLETE nếu thiếu mục bắt buộc. Ghi chú tối đa 2.000 ký tự.

Khi gửi, app xin URL và PUT từng ảnh JPEG theo [HC-72](technician-report-photos.md). Chỉ POST báo cáo khi cả hai lần tải thành công. Nếu bị từ chối, giữ bản nháp trong màn hình để thử lại. Đổi việc sẽ xóa bản nháp. Chỉ hiện thành công khi API trả WORK_DONE.

Kiểm thử trên điện thoại với development build có expo-camera. Thử từ chối quyền, mở cài đặt cấp lại, chụp lại từng ảnh và ngắt mạng khi gửi. Kiểm tra ảnh đúng công việc và công việc biến mất khỏi danh sách sau khi gửi.
