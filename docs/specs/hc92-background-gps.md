# HC-92 · GPS nền trên Android

Dev build EAS, không dùng Expo Go. Khi đăng nhập, quay lại app hoặc đổi trạng thái, app kiểm tra job được giao. Ưu tiên một job EN_ROUTE rồi đến IN_PROGRESS. Xin quyền khi app mở, giải thích trước khi chuyển đến cài đặt vị trí nền. Dịch vụ Android hiển thị thông báo trong lúc theo dõi.

Lấy mẫu mỗi 6 giây nếu hệ điều hành cho phép. Gửi điểm mới nhất mỗi 6 giây từ 5 m/s, 15 giây từ 1 m/s hoặc chưa biết tốc độ, 30 giây dưới 1 m/s. Pin từ 0 đến 20% tăng khoảng gửi lên 60 giây. Không lưu tọa độ để gửi lại. Kiểm tra lại job trước khi gửi HTTP theo HC-47, kèm mocked. Dừng khi hết job hợp lệ, đăng xuất hoặc bị từ chối quyền truy cập job. Không chuyển trạng thái booking.

Kiểm thử thiết bị với hai tài khoản và GPS thật. Cho phép vị trí mọi lúc, chuyển sang EN_ROUTE, khóa màn hình và di chuyển. Kiểm tra sự kiện technician.location của đúng khách và vị trí trên bản đồ HC-49 khi có. Kiểm tra dừng tại ARRIVED, chạy lại ở IN_PROGRESS và mất thông báo sau khi gửi báo cáo. Thử thêm từ chối quyền, hủy từ xa và đăng xuất.
