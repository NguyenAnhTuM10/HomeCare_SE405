# Spec: Web quản trị

- Code: `frontend/src/pages/admin`, khung `frontend/src/layouts/AdminLayout.tsx` · Trạng thái: đang chạy
- Chỉ vai trò `ADMIN`: thiếu token `401`, vai trò khác `403`. Query dùng schema `.strict()`, tham số lạ `400`. Danh sách phân trang `page`, `pageSize` (tối đa 100).

Không có thao tác sửa giá hay số tiền trực tiếp ở bất kỳ màn nào. Mọi điều chỉnh đi qua khoản hoàn, mã ưu đãi hoặc bút toán, có lý do và audit.

| Mục trên menu       | Đường dẫn               | Spec                                                                            |
| ------------------- | ----------------------- | ------------------------------------------------------------------------------- |
| Dashboard           | `/admin/dashboard`      | Mục 1                                                                           |
| Người dùng          | `/admin/users`          | [identity.md](identity.md)                                                      |
| Kỹ thuật viên       | `/admin/technicians`    | Mục 2, đơn xin làm thợ ở [technician-application.md](technician-application.md) |
| Nhật ký kiểm toán   | `/admin/audit-logs`     | Mục 3                                                                           |
| Hỗ trợ              | `/admin/support`        | [support.md](support.md)                                                        |
| Đồ cũ               | `/admin/resale`         | [resale.md](resale.md)                                                          |
| Chợ                 | `/admin/market`         | [market.md](market.md), gồm nút tua nhanh khi trình bày (mục 7)                 |
| Cộng đồng           | `/admin/community`      | [community.md](community.md)                                                    |
| Điều phối           | `/admin/dispatch`       | [dispatch.md](dispatch.md), phần điều phối tay                                  |
| Bản đồ nhiệt        | `/admin/demand-heatmap` | Mục 4                                                                           |
| Đối soát thanh toán | `/admin/payments`       | Mục 5                                                                           |
| Bản đồ realtime     | `/admin/live`           | [tracking.md](tracking.md) mục 5                                                |

## 1. Dashboard và chỉ số

Chọn khoảng ngày (tối đa 366 ngày, giờ Việt Nam). Bấm vào một chỉ số để xem đúng các đơn tạo ra số đó.

- `GET /admin/kpi?from&to`: tổng số và theo từng ngày. `GET /admin/kpi/bookings?from&to&metric`: danh sách đơn gốc, `metric` là `total | cancelled | accept | on-time | complaint | redo | rating`.
- `GET /payments/finance/summary`: tab Tài chính, xem [payments.md](payments.md) mục 13.

| Chỉ số            | Cách tính                                               |
| ----------------- | ------------------------------------------------------- |
| Tỷ lệ hủy         | Đơn hủy / tổng đơn tạo trong khoảng                     |
| Thời gian nhận ca | Trung bình từ lúc tạo tới lần đầu có thợ nhận           |
| Tỷ lệ đúng giờ    | Đến không muộn quá 10 phút / số đơn có mốc đến          |
| Tỷ lệ khiếu nại   | Đơn có ít nhất một khiếu nại / tổng đơn                 |
| Tỷ lệ làm lại     | Đơn làm lại / tổng đơn                                  |
| Điểm trung bình   | Trung bình số sao của đánh giá gắn với đơn trong khoảng |

Phép tính là hàm thuần ở `kpi/domain/kpi.calculator.ts`. Module `kpi` chỉ gọi service của `booking` và `support`.

## 2. Kỹ thuật viên

- `GET /admin/technicians` (lọc trạng thái, tạm ngưng, tìm tên), `POST /admin/technicians`, `PATCH /admin/technicians/:id` (kỹ năng, khu vực, kinh nghiệm, kèm lý do).
- Mã `TECH-xxx` do server sinh. Email, số điện thoại không được trùng bất kỳ tài khoản nào: `TECHNICIAN_IDENTIFIER_TAKEN`.
- Hai trạng thái riêng: **khóa đăng nhập** (admin quyết định, thu hồi phiên ngay) và **tạm ngưng nhận việc** (do nợ, tự động, admin chỉ xem).

## 3. Nhật ký kiểm toán

`GET /admin/audit-logs`, lọc theo `action`, `actorId`, `entityType`, `entityId`, `from`, `to`. Chỉ đọc, không có API sửa hay xóa. Số điện thoại, email, địa chỉ trong `metadata` bị che khi trả ra; bản ghi gốc giữ nguyên.

## 4. Bản đồ nhiệt nhu cầu

`GET /admin/demand-heatmap?days&serviceId` (7 đến 180 ngày, mặc định 60). Đếm lịch đã hoàn tất theo quận và theo giờ. Tọa độ làm tròn thành ô khoảng 1,1 km trước khi trả, không lộ nhà khách.

## 5. Đối soát thanh toán

| Thẻ            | API                                  | Làm được gì                                                                    |
| -------------- | ------------------------------------ | ------------------------------------------------------------------------------ |
| Giao dịch      | `GET /payments/admin/payments`       | Lọc, mở hộp thoại hoàn tiền (`POST /payments/refunds`, bắt buộc lý do)         |
| IPN            | `GET /payments/admin/payment-events` | Xem mọi lần cổng gọi về, kể cả sai chữ ký                                      |
| Hoàn tiền      | `GET /payments/admin/refunds`        | Khoản hoàn và đích đến; khoản cũ chờ chuyển tay ở phía trên                    |
| Sổ cái thợ     | `GET /payments/admin/ledger`         | Bút toán của mọi thợ                                                           |
| Chi trả tuần   | `GET /payments/admin/payouts`        | Đánh dấu đã chuyển; chỉ chi số dư khả dụng dương                               |
| Rút tiền từ Ví | `GET /admin/wallet/withdrawals`      | Nhận xử lý, chuyển khoản bên ngoài, nhập mã giao dịch ([wallet.md](wallet.md)) |

Khóa chống gửi trùng của lần hoàn tiền được giữ tới khi có kết quả rõ ràng, nên đóng mở lại hộp thoại không tạo khoản hoàn thứ hai.

## 6. Kiểm thử

`admin-kpi.e2e`, `admin-audit-log.e2e`, `admin-technicians.e2e`, `admin-reconciliation.e2e`, `demand-heatmap.e2e`, `wallet-withdrawal.e2e`.
