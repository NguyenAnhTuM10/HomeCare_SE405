# Màn web cũ đã đóng băng

Khách và thợ dùng app Expo. Các màn web của khách và thợ trong `frontend/src/features`, `frontend/src/layouts/CustomerLayout.jsx` được chép 1:1 từ `legacy/web`, chạy bằng **dữ liệu giả**, và chỉ giữ lại để đối chiếu giao diện. Không sửa, không nối API thật cho các màn này. Web chỉ còn phát triển phần quản trị ([admin.md](specs/admin.md)).

## 1. Giao diện của app theo gì

- **Màn đặt lịch, thanh toán, hồ sơ cũ:** giữ màu, chữ, icon của prototype; bố cục đổi cho điện thoại.
- **Trang chủ, Chợ, Cộng đồng, Bán hàng, Ví:** dùng bộ `mobile/src/ui`, không theo prototype.
- `tailwindcss 3.4.19` và `lucide 1.71.0` được ghim ở cả web và app. Bản khác đổi bảng màu và nét icon.

## 2. Đối chiếu file

| `frontend/src/…`                         | `legacy/web/src/…`                                            |
| ---------------------------------------- | ------------------------------------------------------------- |
| `features/<tên>/<Tên>Page.jsx`           | `features/<tên>/<Tên>App.jsx`, `customer/pages/Dashboard.jsx` |
| `features/technician/TechnicianPage.jsx` | `features/technician/TechnicianApp.jsx`                       |
| `layouts/CustomerLayout.jsx`             | `customer/App.jsx`                                            |
| `pages/LoginPage.jsx`                    | `portal/RootShell.jsx`                                        |

Các file này không chạy qua Prettier, để `diff` với bản gốc chỉ ra đúng phần đã đổi (đường gọi API và đăng nhập).

## 3. Dữ liệu giả

- `frontend/src/mocks/legacy-server.js` chép lại từng route của backend cũ, chạy trong trình duyệt, tải lại trang là về ban đầu. Dữ liệu gốc: `mocks/seed.json`.
- `apiFetch()` hỏi dữ liệu giả trước, không có thì gọi API thật. Tắt hẳn: `VITE_USE_MOCKS=false`.
- Trang đăng nhập và mọi màn quản trị dùng API thật.

## 4. Lỗi của bản cũ mà API thật không lặp lại

1. Trình duyệt gửi số tiền. API thật tự tính từ bảng giá.
2. Trình duyệt gửi tên thợ, trạng thái. API thật chỉ nhận mã định danh, trạng thái đi qua bảng trạng thái.
3. Mọi mã OTP đều đúng. API thật chỉ ghi nhận đã trả khi kết quả từ cổng có chữ ký hợp lệ.
4. Token lưu trong `localStorage`. Web hiện chỉ giữ trong bộ nhớ, gắn vào yêu cầu qua `apiFetch()`.
