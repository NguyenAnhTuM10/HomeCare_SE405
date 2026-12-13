# HC-51 · Chọn KTV cho lượt offer đầu tiên

Worker xử lý `booking.created` ngay khi đặt, kể cả UNPAID (ADR-0009), và `booking.rescheduled` khi `redispatchRequired`. Khóa dòng booking, kiểm tra PENDING_DISPATCH, chưa gán và đúng version (tạo mới là 0). Mỗi cặp booking/version chỉ ra quyết định một lần dựa trên audit bất biến, kể cả khi offer đã bị từ chối.

Chỉ xét tài khoản TECHNICIAN hoạt động, đang nhận việc, không bị ngưng ở hồ sơ hoặc sổ cái, có kỹ năng đúng nhóm dịch vụ và khu vực đăng ký khớp phường/quận/thành phố. Loại lịch bận giao nhau theo khoảng nửa mở [đầu, cuối). Chỉ ưu tiên ID được chọn khi KTV đủ điều kiện và từng hoàn tất việc cho chính khách này.

## Thang điểm đề xuất

- Khoảng cách Haversine được 30 / (1 + km / 5). Nếu thiếu GPS hoặc mẫu mới nhất bị gắn cờ, chỉ dùng khu vực đăng ký và không cộng điểm khoảng cách.
- Kinh nghiệm sau khi lọc kỹ năng được 1 điểm/năm, tối đa 10. Đánh giá được 4 điểm/sao.
- Tải việc được 15 / (1 + số lịch đang chiếm chỗ).
- Nhận việc được 15 × (số nhận + 1) / (số offer đã kết thúc + 2). Loại offer bị thu hồi trước hạn.
- Giữ việc được tối đa 10 điểm, giảm theo tỷ lệ bỏ sau nhận (KTV chuyển ASSIGNED về PENDING_DISPATCH). Khi hòa ưu tiên ID tăng dần.

## Ghi nhận

Một transaction ghi offer PENDING, audit và outbox `dispatch.offer_created`. Hạn 90 giây cho sửa chữa có mã emergency được lưu ở mốc tạo lịch, 10 phút cho lịch khác và dữ liệu cũ. Không có ứng viên thì ghi audit và `dispatch.manual_required`. Booking vẫn chờ điều phối nên không thêm chuyển trạng thái giả. HC-56 xử lý hết hạn và lượt tiếp theo. Không thêm API hay màn hình.
