# HC-106 — Nợ của khách

Khoản nợ được ghi bằng VND nguyên và chỉ được tất toán khi cổng thử gửi IPN hợp lệ. Khách có **bất kỳ** khoản nợ `OPEN` nào (tiền dịch vụ chưa thu được, phí hủy muộn hoặc khách vắng) không thể tạo lịch mới, không chờ quá hạn; `POST /api/v1/bookings` trả `409 CUSTOMER_DEBT_OVERDUE` (mã giữ nguyên tên cũ để không phá client). App hiện tổng nợ và nút **Trả ngay**.

## API

| Phương thức | Đường dẫn                             | Quyền           | Dữ liệu                                      | Kết quả                                                      |
| ----------- | ------------------------------------- | --------------- | -------------------------------------------- | ------------------------------------------------------------ |
| GET         | `/api/v1/payments/debts/reportable`   | KTV             | Không                                        | `{ bookings: [{ bookingId, code, total, workDoneAt }] }`     |
| POST        | `/api/v1/payments/debts/uncollected`  | KTV được gán    | `Idempotency-Key`, `{ bookingId }`           | `201` khoản nợ `UNPAID_SERVICE`                              |
| GET         | `/api/v1/payments/debts/me`           | Khách chính chủ | Không                                        | `{ debts: [...] }`, chỉ có nợ `OPEN`                         |
| POST        | `/api/v1/payments/debts/:id/checkout` | Khách chính chủ | `Idempotency-Key`, `{ returnTo?: "MOBILE" }` | `201` `{ paymentId, status, amount, expiresAt, paymentUrl }` |

Body dùng schema strict. KTV khác và khách khác nhận `404 NOT_FOUND`; sai vai trò nhận `403 FORBIDDEN`. Khoản nợ đã trả hoặc lịch đang xử lý tiền mặt/cổng trả `409 PAYMENT_NOT_ALLOWED` khi tạo lượt thanh toán mới.

## Quy tắc chống đi vòng

- Chỉ KTV đang được gán mới báo “Chưa thu được”, sau ít nhất 24 giờ kể từ lịch sử chuyển sang `WORK_DONE`, khi lịch còn `UNPAID`. Một lịch có tối đa một khoản `UNPAID_SERVICE`.
- Trong lúc chờ xác nhận hoặc kết luận tiền mặt, lịch được ẩn khỏi danh sách có thể báo nợ. Báo nợ và checkout nợ dịch vụ trả `409 PAYMENT_NOT_ALLOWED`, kể cả trước khi worker mở khiếu nại. Sau kết luận `UNPAID`, mốc 24 giờ vẫn tính từ `WORK_DONE`.
- Phí hủy muộn và khách vắng được chốt từ luật hủy của booking. Khi phí dương, khoản `LATE_CANCELLATION` được ghi trong cùng transaction với lịch sử, audit và outbox. Không lấy số tiền hoặc KTV từ client.
- Mỗi lịch và loại nợ có ràng buộc duy nhất. Khi nợ còn `OPEN`, khóa theo khách bảo vệ kiểm tra ở `POST /bookings` trước thay đổi đồng thời.
- Checkout lấy số tiền từ khoản nợ. Một khoản chỉ có một lượt qua cổng còn hạn; các lần thử sau khi giao dịch kết thúc tạo lượt mới. URL quay về mobile cố định với `debtId`.
- IPN hợp lệ đánh dấu nợ `PAID` cùng transaction với payment. Nợ dịch vụ hoàn tất booking và phát `payment.succeeded`; phí hủy giữ booking `CANCELLED` và phát `payment.cancellation_fee_confirmed` để ghi có KTV. IPN lặp không phát lại sự kiện.
- Khi đã báo nợ dịch vụ, KTV không thể mở thêm luồng thu tiền mặt cho lịch đó.
- Khi tất toán, ghi `customer_debt.paid` đúng một lần trong cùng giao dịch. Nếu quản trị viên hoàn phí hủy và chọn thu hồi phần của kỹ thuật viên, tính theo tỷ lệ phí thực nhận. Khi sự kiện xác nhận phí chưa đến worker, ghi nhận phí gốc trước khi thu hồi. Không tính thu nhập dịch vụ cho lịch đã hủy.

## Module và thứ tự khóa

- Module `customer-debts` (gói 1) sở hữu bảng `customer_debts`: kiểm nợ, ghi nợ, đánh dấu đã trả, sự kiện `customer_debt.created` / `customer_debt.paid`. Module này không import `booking` hay `payments`.
- `booking` gọi `customer-debts` để chặn đặt lịch và ghi phí hủy. `payments` gọi `booking` và `customer-debts` cho báo chưa thu được, checkout trả nợ và IPN.
- Thứ tự khóa: booking → payment (hoặc khoản nợ) → khách. Khóa theo khách luôn xin sau cùng.

## Kiểm thử

E2E xác minh báo nợ sau 24 giờ, chặn tạo lịch, checkout, IPN mở chặn, phí hủy muộn và khách vắng. Dùng `DATABASE_URL_TEST` riêng và Redis database riêng để không đụng dữ liệu phát triển.
