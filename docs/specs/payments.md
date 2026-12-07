# Spec — Thanh toán qua cổng thử

- Module payments · Gói 1 · HC-36 đã duyệt
- Liên quan [ADR-0003](../adr/0003-mock-vnpay-gateway.md), [ADR-0009](../adr/0009-thanh-toan-khi-hoan-thanh-va-so-cai-ktv.md), [luồng nghiệp vụ mục 5.6 và PAY-7](luong-nghiep-vu.md#56-thanh-toán-và-hoàn-tất) và [hợp đồng cổng thử](payment-sandbox.md)

## 1. Mục tiêu

Khách trả tổng tiền đã chốt sau khi công việc hoàn thành. Hệ thống ghi nhận mỗi khoản thu một lần và tự hoàn tất lịch đặt từ IPN đã xác thực.

## 2. Phạm vi

- Trong phạm vi gồm tạo và đọc giao dịch, xử lý IPN sandbox, hết hạn sau 15 phút và thử lại.
- Ngoài phạm vi gồm tiền mặt (HC-105), sổ cái và thu nhập KTV (HC-57/HC-77), hoàn tiền (HC-62), nợ khách (HC-106), màn hình thanh toán (HC-38), cổng VNPay thật và lưu thẻ.

## 3. Luồng người dùng

```mermaid
sequenceDiagram
    participant App as App khách
    participant API as Payments API
    participant Sandbox as Cổng thử
    participant Booking as Booking
    App->>API: POST /api/v1/payments
    API->>Booking: Khóa và đọc WORK_DONE, tổng T và chủ sở hữu
    API-->>App: paymentId và paymentUrl có chữ ký
    App->>Sandbox: Mở paymentUrl
    Sandbox->>API: IPN thành công có chữ ký
    API->>Booking: COMPLETED và PAID trong cùng transaction
    API-->>Sandbox: RspCode 00
    Sandbox-->>App: Trình duyệt quay về returnUrl
    App->>API: GET /api/v1/payments/:id
    API-->>App: SUCCEEDED và paidAt
```

## 4. API (hợp đồng)

| Method | Path                         | Vai trò                | Request                                              | Response                                                     | Lỗi                                                                                                                                                           |
| ------ | ---------------------------- | ---------------------- | ---------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/v1/payments`           | CUSTOMER, chính chủ    | `Idempotency-Key`, body strict `{ bookingId: uuid }` | `201` với `paymentId, status, amount, expiresAt, paymentUrl` | `400 IDEMPOTENCY_KEY_REQUIRED` hoặc `VALIDATION_FAILED`, `401 UNAUTHENTICATED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 PAYMENT_NOT_ALLOWED` hoặc xung đột key |
| GET    | `/api/v1/payments/vnpay/ipn` | Sandbox, xác thực HMAC | Query VNPay đã ký                                    | `200` với `{ RspCode, Message }`                             | Xem bảng dưới                                                                                                                                                 |
| GET    | `/api/v1/payments/:id`       | CUSTOMER, chính chủ    | UUID của payment                                     | `200` với `bookingId, status, amount, paidAt, expiresAt`     | `400 VALIDATION_FAILED`, `401 UNAUTHENTICATED`, `403 FORBIDDEN`, `404 NOT_FOUND`                                                                              |

API trả số tiền nguyên VND, thời gian ISO 8601 UTC và `paidAt: null` cho lượt chưa thu được tiền. Gửi lại cùng `Idempotency-Key` trả phản hồi đã lưu. Dùng key mới khi mở lượt mới sau khi giao dịch cũ kết thúc.

### Quyết định IPN

Mỗi lần nhận được ghi `PaymentEvent` trước khi tra payment. Bảng xét theo thứ tự từ trên xuống. Cột mã là phản hồi của merchant, độc lập với `vnp_ResponseCode` của cổng. [Đặc tả VNPay 2.1](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html)

| Điều kiện                                                | RspCode | Hiệu lực                                           |
| -------------------------------------------------------- | ------- | -------------------------------------------------- |
| Query không hợp lệ, trùng trường hoặc mã merchant sai    | `99`    | Chỉ ghi lần gửi                                    |
| Chữ ký sai                                               | `97`    | Ghi `signatureValid=false`                         |
| Không tìm thấy `txnRef` của cổng                         | `01`    | Chỉ ghi lần gửi                                    |
| `vnp_Amount` khác `Payment.amount × 100`                 | `04`    | Ghi lần gửi với payment tìm được                   |
| Payment đã kết thúc hoặc đã tới `expiresAt`              | `02`    | Ghi lần gửi, không lặp audit hay outbox            |
| Cả `vnp_ResponseCode` và `vnp_TransactionStatus` là `00` | `00`    | Payment `SUCCEEDED`, booking `COMPLETED` và `PAID` |
| `vnp_ResponseCode=24`                                    | `00`    | Payment `CANCELLED`, giữ booking `WORK_DONE`       |
| Kết quả cổng còn lại                                     | `00`    | Payment `FAILED`, giữ booking `WORK_DONE`          |
| Giao dịch DB lỗi                                         | `99`    | Rollback toàn bộ lần ghi để cổng thử lại           |

## 5. Dữ liệu

Dùng `Payment` và `PaymentEvent` hiện có. `txnRef` là 24 ký tự hex viết hoa, duy nhất theo ràng buộc DB và vừa trường mục đích VietQR. Quyền đọc dựa trên chủ booking qua BookingQueryService. Payload IPN lưu các trường đối chiếu đã lọc và cờ xác thực. Chữ ký không được lưu vào nhật ký. Khoản thu thành công ghi `paidAt` theo đồng hồ server và lưu `vnp_TransactionNo`.

## 6. Quy tắc nghiệp vụ và chống bypass

- Theo PAY-7, booking phải ở `WORK_DONE`, chưa `PAID` và có tổng dương theo hợp đồng sandbox. Lệnh tạo khóa booking của khách trước khi đọc giao dịch chờ còn hạn. Các request song song dùng chung lượt đó.
- IPN hợp lệ khóa booking rồi khóa payment theo cùng thứ tự với luồng tạo. Thành công cập nhật trạng thái, lịch sử booking, audit và outbox trong một transaction theo ADR-0009.
- `VNPAY_RETURN_URL` chỉ là đích hiển thị của trình duyệt. Sau khi quay về, app đọc trạng thái qua API có kiểm tra quyền sở hữu.
- Lượt trả hết hiệu lực đúng 15 phút sau khi tạo. Worker lấy hạn tuyệt đối từ sự kiện đã commit và đặt job Redis `payment.expire`. Job chỉ đổi `PENDING` đã tới hạn thành `EXPIRED` và ghi audit một lần. Booking tiếp tục ở `WORK_DONE` để khách mở lượt mới. IPN đến muộn bị từ chối cả khi job chưa cập nhật dòng.
- Khi chạy sandbox, đặt `SANDBOX_TMN_CODE` và `SANDBOX_HASH_SECRET` trùng với `VNPAY_TMN_CODE` và `VNPAY_HASH_SECRET`. Đặt `SANDBOX_IPN_URL` tới route IPN mà sandbox truy cập được. `VNPAY_PAYMENT_URL` mặc định trỏ tới sandbox cổng 4100. Đặt `VNPAY_RETURN_URL` tới trang hiển thị. Trên môi trường deploy, cấu hình `VNPAY_HASH_SECRET` dưới dạng secret và các giá trị merchant/URL trong GitHub environment variables.

## 7. Event

- `payment.created` gồm `paymentId, bookingId, amount, expiresAt`. Worker dùng `paymentId` làm khóa job ổn định để relay gửi lại vẫn chỉ đặt một job.
- `payment.succeeded` gồm `paymentId, bookingId, amount, paidAt`. Booking đã hoàn tất trong transaction xử lý IPN trước khi relay phát sự kiện.

## 8. Kiểm thử

- Unit kiểm thứ tự quyết định IPN, gửi lặp, mốc hết hạn tuyệt đối, hủy và thất bại.
- E2E kiểm quyền và hợp đồng API, tạo song song, ký giống sandbox, phản hồi IPN lỗi, hai IPN thành công đồng thời, rollback, và tạo lại sau khi processor hết hạn một lần.

## 9. Câu hỏi mở

- HC-38 sẽ chọn địa chỉ returnUrl chính thức và cách app giữ `paymentId` để đọc kết quả.
- Chốt nghiệp vụ cho booking có tổng bằng 0 và quy trình đối soát giao dịch cổng báo thu sau mốc hết hạn trước khi triển khai cổng thật.
