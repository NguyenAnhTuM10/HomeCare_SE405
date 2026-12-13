# HC-34 · Công việc kỹ thuật viên trên app

Kỹ thuật viên đăng nhập qua HC-15 và vào tab **Công việc**. Danh sách hiển thị đề nghị còn hiệu lực và việc đang xử lý, có kéo để tải lại và phân trang theo cursor. Chọn một việc sẽ mở màn **Thao tác công việc** trong cùng tab. Nút **Đăng xuất** luôn hiện trên đầu danh sách.

- `GET /api/v1/technician/jobs` dùng bộ lọc strict và phân trang của HC-30.
- `GET /api/v1/technician/jobs/:bookingId` dùng cùng tiêu chí hiển thị với danh sách mặc định. Chỉ vai trò TECHNICIAN được gọi. Booking và offer được lọc bằng ID từ token. Trả 404 qua `AppException` nếu việc nằm ngoài phạm vi của kỹ thuật viên; offer chỉ hiện địa bàn theo hợp đồng dữ liệu HC-30.
- `PUT /api/v1/technician/jobs/:bookingId/status` dùng schema strict của HC-35. Offer → nhận việc, đã nhận → di chuyển hoặc trả việc có lý do, đang di chuyển → đến nơi, đã đến → bắt đầu hoặc báo khách vắng. API quyết định điều kiện chuyển và ghi trạng thái, lịch sử, audit, outbox trong cùng transaction. Màn chi tiết tải lại từ API sau khi chuyển.
- Gửi báo cáo để chuyển sang `WORK_DONE` thuộc HC-54. Kỹ thuật viên có thể thấy trạng thái này trên danh sách khi báo cáo đã được gửi.

## Kiểm tra trên thiết bị

Đặt `EXPO_PUBLIC_API_URL` thành URL API kết thúc bằng `/api/v1` nếu app cần truy cập máy chủ khác. Đăng nhập bằng tài khoản kỹ thuật viên có việc được gán. Kiểm tra danh sách, mở chi tiết, đổi trạng thái, quay lại để kiểm tra dữ liệu mới và đăng xuất. Mở đường dẫn chi tiết bằng phiên khách hàng và gọi API bằng kỹ thuật viên khác để kiểm tra phân quyền.

Đối chiếu hai màn với mục Công việc ở `legacy/web/src` tại cùng chiều rộng điện thoại. Đối chiếu bảng màu slate/sky, icon, badge trạng thái, thẻ và nút. Chụp danh sách và chi tiết với cùng bộ dữ liệu để đính kèm PR.
