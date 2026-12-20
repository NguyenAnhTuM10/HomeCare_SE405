# HC-34 · Công việc kỹ thuật viên trên app

Kỹ thuật viên đăng nhập qua HC-15 và vào tab **Công việc**. Danh sách hiển thị đề nghị còn hiệu lực và việc đang xử lý, có kéo để tải lại và phân trang theo cursor. Chọn một việc sẽ mở màn **Thao tác công việc** trong cùng tab. Nút **Đăng xuất** luôn hiện trên đầu danh sách.

- `GET /api/v1/technician/jobs` dùng bộ lọc strict và phân trang của HC-30.
- `GET /api/v1/technician/jobs/:bookingId` dùng cùng tiêu chí hiển thị với danh sách mặc định, thêm việc `COMPLETED` của chính thợ để xem lại sau khi thu tiền (tên và địa chỉ khách vẫn ẩn sau 24 giờ). Chỉ vai trò TECHNICIAN được gọi. Booking và offer được lọc bằng ID từ token. Trả 404 qua `AppException` nếu việc nằm ngoài phạm vi của kỹ thuật viên; offer chỉ hiện địa bàn theo hợp đồng dữ liệu HC-30.
- `PUT /api/v1/technician/jobs/:bookingId/status` dùng schema strict của HC-35. Offer → nhận việc, đã nhận → di chuyển hoặc trả việc có lý do, đang di chuyển → đến nơi, đã đến → bắt đầu hoặc báo khách vắng. API quyết định điều kiện chuyển và ghi trạng thái, lịch sử, audit, outbox trong cùng transaction. Màn chi tiết tải lại từ API sau khi chuyển.
- Gửi báo cáo để chuyển sang `WORK_DONE` thuộc HC-54. Kỹ thuật viên có thể thấy trạng thái này trên danh sách khi báo cáo đã được gửi.

## Kiểm tra trên thiết bị

Đặt `EXPO_PUBLIC_API_URL` thành URL API kết thúc bằng `/api/v1` nếu app cần truy cập máy chủ khác. Đăng nhập bằng tài khoản kỹ thuật viên có việc được gán. Kiểm tra danh sách, mở chi tiết, đổi trạng thái, quay lại để kiểm tra dữ liệu mới và đăng xuất. Mở đường dẫn chi tiết bằng phiên khách hàng và gọi API bằng kỹ thuật viên khác để kiểm tra phân quyền.

## Ảnh đối chiếu

Ảnh app chụp trên Pixel 5 với Expo Go. Ảnh web lấy từ bản tham chiếu `/technician` được chuyển từ prototype ở chiều rộng tương đương. Hai bên dùng dữ liệu mẫu của prototype; ảnh chi tiết cùng mở việc `HC-2411`. App chuyển điều hướng xuống tab dưới và giới hạn thông tin cùng nút thao tác theo hợp đồng API.

| Màn hình  | Prototype web                                     | App Android                                        |
| --------- | ------------------------------------------------- | -------------------------------------------------- |
| Danh sách | ![Danh sách web](assets/hc34/prototype-list.png)  | ![Danh sách Android](assets/hc34/native-list.png)  |
| Chi tiết  | ![Thao tác web](assets/hc34/prototype-detail.png) | ![Thao tác Android](assets/hc34/native-detail.png) |
