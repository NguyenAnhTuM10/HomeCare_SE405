# HC-92 · GPS nền trên Android

Dev build EAS, không dùng Expo Go. Khi đăng nhập, quay lại app hoặc đổi trạng thái, app kiểm tra job được giao. Ưu tiên một job EN_ROUTE rồi đến IN_PROGRESS. Xin quyền khi app mở, giải thích trước khi chuyển đến cài đặt vị trí nền. Dịch vụ Android hiển thị thông báo trong lúc theo dõi.

Lấy mẫu mỗi 6 giây nếu hệ điều hành cho phép. Gửi điểm mới nhất mỗi 6 giây từ 5 m/s, 15 giây từ 1 m/s hoặc chưa biết tốc độ, 30 giây dưới 1 m/s. Pin từ 0 đến 20% tăng khoảng gửi lên 60 giây. Không lưu tọa độ để gửi lại. Kiểm tra lại job trước khi gửi HTTP theo HC-47, kèm mocked. Dừng khi hết job hợp lệ, đăng xuất hoặc bị từ chối quyền truy cập job. Không chuyển trạng thái booking.

Kiểm thử thiết bị với hai tài khoản và GPS thật. Cho phép vị trí mọi lúc, chuyển sang EN_ROUTE, khóa màn hình và di chuyển. Kiểm tra sự kiện technician.location của đúng khách và vị trí trên bản đồ HC-49 khi có. Kiểm tra dừng tại ARRIVED, chạy lại ở IN_PROGRESS và mất thông báo sau khi gửi báo cáo. Thử thêm từ chối quyền, hủy từ xa và đăng xuất.

## Tab Vị trí của thợ

Thẻ Theo dõi vị trí kiểm tra lần lượt nền tảng, dịch vụ GPS, quyền khi dùng, quyền “Luôn cho phép”, công việc cần gửi, lỗi mạng, lần gửi thành công và chờ tín hiệu. Nút xin lại quyền dùng luồng đồng ý hiện có. Màn hình tải lại khi mở tab hoặc quay lại app từ Cài đặt.

Thẻ dùng mã lịch, giờ nhận phản hồi gửi thành công, sai số, dấu hiệu giả lập và loại lỗi từ bộ nhớ của tiến trình hiện tại. Đăng xuất xóa trạng thái này. Tác vụ nền Android có thể chạy ở tiến trình riêng, vì vậy phiên mới báo “Chưa gửi lần nào kể từ khi mở app” khi chưa quan sát được lần gửi. Cảnh báo khi lần gửi cũ hơn hai phút hoặc sai số trên 100 m. Tọa độ không đi vào trạng thái hiển thị hay nơi lưu trữ.

Điểm hẹn dùng API công việc hiện có, ưu tiên EN_ROUTE rồi IN_PROGRESS. Khi không còn lịch gửi GPS, màn dùng lịch ARRIVED trước rồi lịch ASSIGNED theo thứ tự giờ hẹn tăng dần của API. “Chỉ đường” chuyển địa chỉ chữ mà API trả về sang Google Maps.

Kiểm thử trên Android bằng cách thu hồi quyền khi dùng, thu hồi quyền chạy nền, tắt dịch vụ vị trí, ngắt mạng khi đang gửi và kết thúc công việc. Quay lại app sau mỗi lần đổi Cài đặt để kiểm tra trạng thái và nút khắc phục tương ứng. Mở tab trên web để kiểm tra trạng thái chỉ hỗ trợ gửi trên app Android và kiểm tra hai nút ở thẻ điểm hẹn.
