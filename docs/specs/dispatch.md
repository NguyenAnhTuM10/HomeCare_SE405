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

Một transaction ghi offer PENDING, audit và outbox `dispatch.offer_created`. Hạn 90 giây cho sửa chữa có mã emergency được lưu ở mốc tạo lịch, 10 phút cho lịch khác và dữ liệu cũ. Không có ứng viên thì ghi audit và `dispatch.manual_required`. Booking vẫn chờ điều phối nên không thêm chuyển trạng thái giả.

## HC-56 · Vòng đời offer

- KTV nhận bằng PUT `/technician/jobs/:bookingId/status` với ASSIGNED. PUT `/technician/jobs/:bookingId/decline` nhận đúng `{ offerExpiresAt }` của lời mời đang hiển thị. Thành công trả 204, sai vai trò 403, sai chủ hoặc lời mời cũ 409.
- Khóa booking trước khi xử lý. Từ chối và hết hạn ghi offer, audit, outbox rồi xếp hạng lại trong cùng transaction. Bỏ qua người đã từ chối/hết hạn trong phiên bản này và người từng trả việc này. Không đổi trạng thái booking khi chỉ đổi offer.
- Worker nghe outbox, dùng BullMQ HC-86 với ID theo offer hoặc booking/version. Trả việc ASSIGNED → PENDING_DISPATCH có lý do, được tính vào lịch sử bỏ việc và kích hoạt điều phối ưu tiên 1.
- Hết ứng viên phát dispatch.manual_required cho HC-60. Hạn nhận tối đa 10 phút (khẩn 90 giây), không vượt quá giờ hẹn trừ một giờ. Tại mốc này, nếu vẫn chờ và đúng phiên bản, SYSTEM hủy NO_TECHNICIAN qua BookingTransitionService, miễn phí, hoàn lượt voucher, báo khách qua booking.status_changed. Job cũ không được thay đổi lịch mới.

## HC-60 · Điều phối tay

Chỉ ADMIN truy cập /admin/dispatch. GET /admin/dispatch trả các đơn PENDING_DISPATCH chưa gán theo giờ hẹn. Bộ lọc chưa có KTV nhận gồm đơn không còn offer PENDING, kể cả khi HC-56 đã hết ứng viên. GET /admin/dispatch/:id/candidates trả tên và điểm theo HC-51. Admin có thể mời lại người từng từ chối nếu vẫn đủ điều kiện.

PUT /admin/dispatch/:id nhận version, offerId (null nếu không có), technicianId và mode. Khóa hồ sơ KTV trước booking, kiểm tra lại điều kiện và hạn HC-56. Nếu phiên bản hoặc lời mời đã đổi thì trả 409. Sai vai trò trả 403.

- offer thu hồi lời mời cũ, phát dispatch.offer_created và giữ nguyên trạng thái đến khi KTV nhận.
- force yêu cầu reason từ 1 đến 500 ký tự sau khi bỏ khoảng trắng hai đầu. Thu hồi offer và chuyển ASSIGNED qua BookingTransitionService, ghi lý do trong lịch sử và audit cùng transaction với outbox. Không tính ép gán là KTV tự nhận offer.

Ảnh dữ liệu mẫu gồm [màn điều phối](assets/hc60/dispatch.png) và [màn admin tham chiếu](assets/hc60/users.png).
