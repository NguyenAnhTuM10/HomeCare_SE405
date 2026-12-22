# Spec: Web admin — Dashboard nghiệp vụ + tab Tài chính (HC-131)

- Vùng code: `frontend/src/pages/admin/AdminDashboardPage.tsx`, `frontend/src/layouts/AdminLayout.tsx`, `frontend/src/App.tsx`
- Phụ thuộc API: HC-129 (`GET /admin/kpi`, `GET /admin/kpi/bookings`) và HC-130 (`GET /payments/finance/summary`)
- Trạng thái: Đã triển khai giao diện

## 1. Màn hình

Route `/admin/dashboard` (nav **Dashboard** trong `AdminLayout`, chỉ ADMIN qua `RequireAuth`), dùng chung phong cách admin hiện có: Tailwind 3.4.19, lucide 1.71.0, tông slate/sky, tiếng Việt.

- **Bộ lọc khoảng ngày**: Từ ngày / Đến ngày (mặc định 7 ngày gần nhất theo ngày Việt Nam), nút Làm mới; đổi ngày tự cập nhật truy vấn (TanStack Query key theo `from`,`to`). Ngày gửi API là mốc đầu ngày Việt Nam (+07:00), `to` là đầu ngày kế tiếp.
- **Tab Vận hành**:
  - 7 thẻ KPI bấm được: Số đơn, Tỷ lệ hủy, Thời gian nhận ca, Tỷ lệ đúng giờ, Tỷ lệ khiếu nại, Tỷ lệ làm lại, Điểm trung bình (kèm mô tả tử/mẫu).
  - **Biểu đồ theo ngày** (CSS bar chart, không thêm thư viện): tổng đơn / hủy / hoàn tất theo từng ngày, có legend và tooltip.
  - **Danh sách đơn gốc**: bấm thẻ KPI sẽ gọi `/admin/kpi/bookings?metric=...` với đúng khoảng ngày đang chọn; hiển thị mã đơn, dịch vụ, khách, giờ hẹn, trạng thái và ghi chú chỉ số (ví dụ "Trễ 25 phút", "3 sao"); có nút đóng. Bấm thẻ khác đổi danh sách; đổi khoảng ngày cập nhật cả KPI và danh sách đang mở.
- **Tab Tài chính**: gọi `/payments/finance/summary` theo cùng khoảng ngày; 8 thẻ: doanh thu đã thu (cổng/tiền mặt/số giao dịch), hoàn tiền, phần KTV, hoa hồng sàn, chờ chi trả KTV, công nợ KTV, công nợ khách, callback IPN lỗi; hiển thị thời điểm cập nhật.
- Trạng thái đang tải / lỗi (`role="alert"`) / rỗng bằng tiếng Việt; nút KPI có `aria-pressed`, tab có `role="tab"`.

## 2. Kiểm tra

- `tsc --noEmit` frontend: không phát sinh lỗi mới (ngoài lỗi nền `support/Tickets.tsx`); ESLint các file đổi: 0 lỗi; Prettier đã chạy.
- AC1 (mở staging, đổi khoảng ngày cập nhật) và AC2 (bấm số liệu ra danh sách đơn gốc): logic client nối đúng query key/API; **chưa mở trình duyệt/không có ảnh chụp** trong môi trường này, cần kiểm tra trực quan khi review trên staging sau khi HC-129 được merge.
