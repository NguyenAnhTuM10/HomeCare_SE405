# HC-83 · Bản đồ vị trí thợ

Chỉ ADMIN mở /admin/live và GET /api/v1/admin/live. Trình duyệt tải lại mỗi 5 giây khi mở trang. Mỗi điểm gồm tên thợ, mã đơn, trạng thái, tọa độ và giờ ghi nhận. Chỉ lấy GPS mới nhất trong Redis của thợ được phân công cho đơn EN_ROUTE hoặc IN_PROGRESS, đạt ngưỡng chính xác khi đến nơi, không bị đánh dấu và tối đa 120 giây tuổi. Không có GPS hợp lệ thì ẩn điểm. Khi lỗi tải, xóa điểm và cho thử lại.

Chọn đơn để xem vị trí trên nền OpenStreetMap của CARTO. Máy chủ bản đồ nhận yêu cầu ô bản đồ theo vùng xem. Không trả thông tin khách hàng, không lưu lịch sử trên trình duyệt. Chỉ đọc nên không có chuyển trạng thái, lịch sử, audit hay outbox mới.
