# Spec — Thanh toán qua cổng thử và tiền mặt

- Module payments · Gói 1 · HC-36 và HC-105
- Liên quan [ADR-0003](../adr/0003-mock-vnpay-gateway.md), [ADR-0009](../adr/0009-thanh-toan-khi-hoan-thanh-va-so-cai-ktv.md), [luồng nghiệp vụ mục 5.6, PAY-6 và PAY-7](luong-nghiep-vu.md#56-thanh-toán-và-hoàn-tất) và [hợp đồng cổng thử](payment-sandbox.md)

## 1. Mục tiêu

Khách trả tổng tiền đã chốt sau khi công việc hoàn thành. Hệ thống ghi nhận khoản thu một lần và hoàn tất lịch từ IPN đã xác thực hoặc kết quả xác nhận tiền mặt theo PAY-6.

## 2. Phạm vi

- HC-36 gồm tạo và đọc giao dịch, xử lý IPN sandbox, hết hạn sau 15 phút và thử lại. HC-105 bổ sung xác nhận tiền mặt hai phía và tự xác nhận sau 24 giờ.
- Các ticket riêng phụ trách mở khiếu nại (HC-63), sổ cái và thu nhập KTV (HC-57/HC-77), hoàn tiền (HC-62), nợ khách (HC-106), màn hình thanh toán (HC-38), cổng VNPay thật và lưu thẻ.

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

Dùng `Payment` và `PaymentEvent` hiện có. Với cổng, `txnRef` là 24 ký tự hex viết hoa, duy nhất theo ràng buộc DB và vừa trường mục đích VietQR. Quyền đọc dựa trên chủ booking qua BookingQueryService. Payload IPN lưu các trường đối chiếu đã lọc và cờ xác thực. Chữ ký không được lưu vào nhật ký. Khoản thu qua cổng thành công ghi `paidAt` theo đồng hồ server và lưu `vnp_TransactionNo`.

## 6. Quy tắc nghiệp vụ và chống bypass

- Theo PAY-7, booking phải ở `WORK_DONE`, chưa `PAID` và có tổng dương theo hợp đồng sandbox. Lệnh tạo khóa booking của khách trước khi đọc giao dịch chờ còn hạn. Các request song song dùng chung lượt đó. Checkout trả `409 PAYMENT_NOT_ALLOWED` khi khoản tiền mặt đang chờ xác nhận hoặc kết luận.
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
- Chốt cách xử lý booking có tổng bằng 0 qua cổng và quy trình đối soát giao dịch cổng báo thu sau mốc hết hạn trước khi triển khai cổng thật.

## 10. Tiền mặt (HC-105)

Khi booking ở `WORK_DONE` và `UNPAID`, KTV được gán báo đã thu tổng `T` từ `Booking.total`. Lệnh này ghi một `Payment` với `method=CASH`, `provider=cash`, mã tham chiếu nội bộ duy nhất và trạng thái `PENDING`. Khách chính chủ trả lời đã trả hoặc chưa trả. Hệ thống xử lý hai phía theo ADR-0009 mục 2 và PAY-6.

### API

Cả hai lệnh POST yêu cầu JWT và `Idempotency-Key`, kiểm body bằng schema strict. Phản hồi gồm `paymentId, bookingId, status, amount, paidAt, expiresAt`. Số tiền tính bằng VND nguyên, thời gian là ISO 8601 UTC. `GET /api/v1/payments/:id` trả chi tiết tiền mặt cho khách chính chủ theo cùng hợp đồng ở mục 4.

| Method | Path                                              | Quyền           | Body                                 | Thành công                 |
| ------ | ------------------------------------------------- | --------------- | ------------------------------------ | -------------------------- |
| POST   | `/api/v1/payments/cash/collected`                 | KTV được gán    | `{ bookingId: uuid }`                | `201`                      |
| POST   | `/api/v1/payments/cash/confirm`                   | Khách chính chủ | `{ bookingId: uuid, paid: boolean }` | `200`                      |
| GET    | `/api/v1/payments/bookings/:bookingId/collection` | KTV được gán    |                                      | `200 TechnicianCollection` |

Thiếu JWT trả `401 UNAUTHENTICATED`, sai vai trò trả `403 FORBIDDEN`, lịch không tồn tại hoặc không thuộc người gọi trả `404 NOT_FOUND`. Thiếu hoặc sai key trả `400 IDEMPOTENCY_KEY_REQUIRED`; sai body, gồm cả việc gửi `amount`, trả `400 VALIDATION_FAILED`. Lịch chưa đủ điều kiện, chưa có khoản tiền mặt để xác nhận hoặc đang có giao dịch cổng còn hạn trả `409 PAYMENT_NOT_ALLOWED`. Giao dịch cổng đã qua hạn cho phép báo thu tiền mặt kể cả khi job hết hạn của cổng chưa cập nhật trạng thái.

### Trạng thái thu tiền cho KTV

GET collection chỉ đọc và không khóa hàng. UUID không hợp lệ trả `400 VALIDATION_FAILED`. KTV khác và lịch không tồn tại cùng trả `404 NOT_FOUND`. Phản hồi `TechnicianCollection` gồm `bookingId, total, state, method, expiresAt, paidAt`. `total` luôn là `Booking.total` (T tính bằng VND).

| Ưu tiên | Trạng thái        | Điều kiện                                                         | `method`                               | Thời gian                        |
| ------- | ----------------- | ----------------------------------------------------------------- | -------------------------------------- | -------------------------------- |
| 1       | `PAID`            | Booking đã `PAID`                                                 | Phương thức khoản đã thanh toán nếu có | `paidAt` nếu có                  |
| 2       | `NOT_READY`       | Booking chưa trả tiền và khác `WORK_DONE`, gồm cả `CANCELLED`     | `null`                                 |                                  |
| 3       | `DEBT_REPORTED`   | Khoản nợ dịch vụ đã được ghi và booking chưa `PAID`               | `null`                                 |                                  |
| 4       | `CASH_PENDING`    | Khoản tiền mặt gần nhất còn `PENDING`                             | `CASH`                                 | `expiresAt` là hạn tự xác nhận   |
| 5       | `GATEWAY_PENDING` | Có giao dịch cổng `PENDING` với `expiresAt` lớn hơn thời điểm đọc | `GATEWAY`                              | `expiresAt` là hạn của lượt cổng |
| 6       | `CASH_UNPAID`     | Admin kết luận khách chưa trả (`FAILED / UNPAID`)                 | `CASH`                                 |                                  |
| 7       | `CASH_DISPUTED`   | Khách phủ nhận khoản tiền mặt gần nhất, đang chờ kết luận         | `CASH`                                 |                                  |
| 8       | `READY`           | Có thể báo thu tiền mặt theo trạng thái hiện tại                  | `null`                                 |                                  |

Các trường thời gian còn lại là `null`. Giao dịch cổng quá hạn không chặn thu tiền mặt kể cả khi còn `PENDING`. Lệnh báo thu kiểm lại điều kiện trong giao dịch ghi vì trạng thái có thể thay đổi sau khi app đọc.

### Trạng thái và mốc tự xác nhận

| Tác nhân và thao tác                  | Payment     | Booking              | Sự kiện                  |
| ------------------------------------- | ----------- | -------------------- | ------------------------ |
| KTV báo đã thu lần đầu                | `PENDING`   | `WORK_DONE / UNPAID` | `payment.cash_collected` |
| Khách xác nhận `paid=true`            | `SUCCEEDED` | `COMPLETED / PAID`   | `payment.cash_confirmed` |
| Khách phủ nhận `paid=false`           | `FAILED`    | `WORK_DONE / UNPAID` | `payment.cash_disputed`  |
| Job đến hạn và khoản tiền mặt còn chờ | `SUCCEEDED` | `COMPLETED / PAID`   | `payment.cash_confirmed` |

- Dùng `Payment.expiresAt` làm mốc tự xác nhận, đúng 24 giờ kể từ lúc KTV báo đã thu. Mốc này tính riêng với thời hạn báo chưa thu được tiền của PAY-3. Listener đọc `autoConfirmAt` từ Outbox sau commit và đặt job `payment.cash_auto_confirm` trong queue `payments-cash` với định danh theo payment.
- Job xét `PENDING CASH` và mốc hạn dưới khóa booking → payment, cùng thứ tự với API và IPN. Khi phản hồi và job đến đồng thời, giao dịch chốt trước giữ kết quả. Audit tự xác nhận có `actorId` và `actorRole` bằng `null`, metadata chứa `reason: AUTO_CONFIRM_TIMEOUT`; lịch sử booking ghi actor `SYSTEM`.
- Gửi lại cùng key nhận phản hồi đã lưu. Key mới khi báo thu đang `PENDING` nhận cùng payment và cùng mốc hạn. Key mới khi xác nhận nhận kết quả đã chốt. Job chạy lại, job gặp khoản đã chốt và các lần xác nhận lặp đều bỏ qua ghi audit và Outbox. Sau khi khách phủ nhận, lệnh báo thu tiền mặt mới trả `409` để giữ kết quả chờ HC-63.
- Cả IPN lẫn job `payment.expire` chỉ xử lý `GATEWAY`. Thanh toán thành công ghi `paidAt`, booking, lịch sử, audit và Outbox trong cùng transaction.

### Sau khi khách báo chưa trả

Khoản tiền mặt bị phủ nhận giữ `FAILED` với `cashDecision: null`. Worker mở `CASH_MISMATCH` hoặc gộp vào khiếu nại đang mở. Server trả `409 PAYMENT_NOT_ALLOWED` khi mở cổng, checkout nợ dịch vụ hoặc báo nợ nếu khoản tiền mặt mới nhất còn `PENDING` hoặc `FAILED` và chưa kết luận, kể cả trước khi worker xử lý. App đọc `cashDecision` từ `GET /payments/booking/:id`.

Theo quyết định chủ dự án ngày 20/12/2026, admin được kết luận thay khách khi có căn cứ và phải ghi lý do. Lịch phải còn `WORK_DONE / UNPAID`, không có nợ dịch vụ mở hoặc lượt cổng còn hạn.

| Kết luận       | Khoản tiền mặt     | Lịch và cách thu                                                                                                                         |
| -------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Khách đã trả   | `SUCCEEDED / PAID` | `COMPLETED / PAID`, ghi đúng một bút toán `CASH_SETTLEMENT = E − T`.                                                                     |
| Khách chưa trả | `FAILED / UNPAID`  | Khách trả qua cổng. Thẻ KTV hiện `CASH_UNPAID` khi không còn phiên cổng hay nợ. KTV chỉ báo nợ sau 24 giờ và không báo thu tiền mặt lại. |

### Hợp đồng sự kiện

| Sự kiện                  | Payload                                                            | Bên nhận                                                                                                |
| ------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `payment.cash_collected` | `paymentId, bookingId, customerId, amount, autoConfirmAt`          | Worker đặt job 24 giờ và gửi thông báo yêu cầu khách xác nhận (xem [spec thông báo](notifications.md)). |
| `payment.cash_confirmed` | `paymentId, bookingId, technicianId, amount, paidAt`               | HC-77 dùng `amount` là `T` để ghi `+E − T` khả dụng ngay.                                               |
| `payment.cash_disputed`  | `paymentId, bookingId, customerId, technicianId`                   | HC-63 thuộc gói 3 dùng để mở khiếu nại.                                                                 |
| `payment.cash_decided`   | `paymentId, bookingId, customerId, technicianId, amount, decision` | Thông báo kết quả cho khách và KTV.                                                                     |

Outbox có thể phát lại. HC-63 và HC-77 dùng `paymentId` để chống mở khiếu nại hoặc ghi sổ trùng. E2E kiểm phân quyền, xung đột phương thức, gửi lặp, rollback, job 24 giờ và cách ly với IPN/job hết hạn.

## 11. Sổ cái thu nhập KTV (HC-57)

Theo PAY-2 và ADR-0009 mục 3, `payment.succeeded` cho booking `COMPLETED` tạo một bút toán `EARNING` chờ giải ngân. Booking cung cấp `G = Booking.subtotal`, catalog cung cấp `COMMISSION_RATE_BP` với mặc định 2.000 (20%) khi chưa có dữ liệu seed. Tính `E = floor(G × (10.000 − COMMISSION_RATE_BP) / 10.000)`, làm tròn xuống đến đồng. Voucher do sàn tài trợ nên mức giảm và tổng tiền khách trả `T` đứng ngoài công thức thu nhập.

```mermaid
stateDiagram-v2
    [*] --> PENDING: Thu app thành công
    PENDING --> AVAILABLE: Đến hạn hoặc khách xác nhận
    PENDING --> HELD: Mở khiếu nại
    [*] --> HELD: Thu app khi đang có khiếu nại
    HELD --> PENDING: Đã xử lý hết khiếu nại
```

- Hạn `availableAt` bằng `paidAt + 24 giờ`. Listener đặt job `ledger.release_earning` trong queue `payments-earnings` sau khi commit. `source_key = payment.succeeded:<paymentId>` giữ đúng một bút toán. Định danh job theo ID bút toán cho phép relay đặt lại nếu Redis lỗi.
- `HELD` chặn cả job và xác nhận của khách. Payments lưu định danh khiếu nại đã nhận để xử lý được sự kiện đến trước bút toán hoặc sự kiện mở bị phát lại sau khi đã giải quyết. Khi mọi khiếu nại của booking đã đóng, bút toán về `PENDING`. Nếu đã đến hạn, transaction gỡ giữ giải ngân ngay bằng cùng policy của job.
- Sổ cái giữ nguyên số tiền gốc để đối soát. Quy trình chỉ cập nhật trạng thái, mốc giải ngân và thời điểm sửa dòng. Giải ngân thay đổi trạng thái, ghi audit và ghi `ledger.earning_released` trong cùng transaction. Việc thu hồi bút toán đã `AVAILABLE` thuộc HC-62/HC-77.
- HC-77 mở rộng sổ cái ở mục 12.

### API

| Method | Path                                             | Quyền           | Body                  | Thành công |
| ------ | ------------------------------------------------ | --------------- | --------------------- | ---------- |
| POST   | `/api/v1/payments/earnings/confirm-satisfaction` | Khách chính chủ | `{ bookingId: uuid }` | `200`      |
| GET    | `/api/v1/payments/earnings/me`                   | KTV             |                       | `200`      |

- POST yêu cầu JWT, `Idempotency-Key` và body strict. Lịch của người khác hoặc không tồn tại trả `404`. Lịch chưa `COMPLETED` hoặc bút toán đang chờ worker ghi trả `409 EARNING_NOT_READY`. Bút toán đang `HELD` trả `409 EARNING_HELD`. Xác nhận thành công trả bút toán `AVAILABLE`. Xác nhận lặp trả bút toán đã giải ngân mà không ghi sự kiện thứ hai.
- GET trả `{ totals: { pending, available, held }, entries }`. Tổng tính trên toàn bộ bút toán thu nhập của KTV đăng nhập. `entries` gồm tối đa 50 bút toán, mới nhất trước theo `createdAt` rồi `id`. Số tiền là VND nguyên và mốc giờ dùng ISO 8601 UTC.

### Hợp đồng sự kiện

| Sự kiện                   | Payload                                                           | Bên nhận                                               |
| ------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------ |
| `payment.succeeded`       | `paymentId, bookingId, amount, paidAt`                            | Payments ghi thu nhập qua cổng và đặt job 24 giờ.      |
| `dispute.opened`          | `bookingId, disputeId, occurredAt`                                | Payments giữ các bút toán đang chờ của booking.        |
| `dispute.resolved`        | `bookingId, disputeId, occurredAt, outcome`                       | Payments xét gỡ giữ và giải ngân khi đã đến hạn.       |
| `ledger.earning_released` | `entryId, technicianId, bookingId, paymentId, amount, releasedAt` | Bên nhận có thể dùng `entryId` để bỏ qua lần phát lặp. |

Gói 3 phát các sự kiện khiếu nại ở HC-63. `outcome` là chuỗi kết quả khác rỗng do gói đó cung cấp. E2E của HC-57 kiểm số tiền sau voucher, quyền truy cập, job trước và sau hạn, gửi lặp, rollback khi Outbox lỗi và giải quyết khiếu nại trước hoặc sau hạn.

## 12. Sổ cái kỹ thuật viên và chi trả (HC-77)

| Loại bút toán      | Khi ghi                                                                         | Số tiền và trạng thái                                                                       |
| ------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `EARNING`          | Thu thành công qua cổng                                                         | `+E`, chờ giải ngân theo mục 11                                                             |
| `CASH_SETTLEMENT`  | Khách xác nhận đã trả tiền mặt hoặc job tự xác nhận sau 24 giờ                  | `E − T`, khả dụng ngay. Sàn có thể nợ KTV nếu voucher làm `T < E`.                          |
| `CANCELLATION_FEE` | Nhận `payment.cancellation_fee_confirmed` sau khi khách thanh toán phí hủy muộn | `round(phí × 80%)`, khả dụng ngay                                                           |
| `REFUND_RECOVERY`  | Hoàn thành khoản hoàn thuộc phần chịu của KTV                                   | Âm theo tỷ lệ hoàn tích lũy trên `E`. Đi theo trạng thái của thu nhập gốc tới lúc khả dụng. |
| `PAYOUT`           | Admin xác nhận đã chuyển tiền cho KTV trong đợt hiện tại                        | Trừ số dư khả dụng dương, ghi khả dụng ngay                                                 |

Tổng số dư khả dụng là tổng các dòng `AVAILABLE`. Thu nhập `PENDING` và `HELD` được cộng riêng. Khoản thu hồi sau khi chi trả có thể làm số dư âm, sẽ được bù bằng thu nhập khả dụng sau. API sổ cái của KTV lấy danh tính từ JWT và có thể trả `bookingId: null` cho chi trả theo tuần. Số tiền của bút toán được giữ nguyên sau khi ghi. Trạng thái giữ hoặc giải ngân của thu nhập qua cổng và khoản thu hồi đi kèm được cập nhật trong cùng transaction.

### API chi trả

| Method | Path                                                 | Quyền | Body                             | Thành công |
| ------ | ---------------------------------------------------- | ----- | -------------------------------- | ---------- |
| GET    | `/api/v1/payments/payouts`                           | Admin |                                  | `200`      |
| POST   | `/api/v1/payments/payouts/:technicianId/transferred` | Admin | `{ weekStart, balanceRevision }` | `201`      |

- Tuần hiện tại bắt đầu vào thứ Hai theo giờ Việt Nam. GET trả `{ weekStart, eligible, transferred }`. Mỗi mục đủ điều kiện mang `technicianId`, `amount` (VND) và `balanceRevision`. Mỗi mục đã chuyển mang `entryId`, `technicianId`, `weekStart`, `amount` và `transferredAt`.
- POST yêu cầu JWT vai trò Admin, UUID KTV hợp lệ và `Idempotency-Key`. Body strict chỉ nhận tuần và bản tổng đã hiển thị. Server tính lại số tiền từ sổ cái dưới khóa của KTV, trả `409 CONFLICT` nếu tuần hoặc số dư thay đổi hoặc nếu không đủ điều kiện. Lặp lại cùng KTV và tuần đã ghi trả kết quả cũ. Thao tác chuyển tiền ngân hàng thực hiện bên ngoài hệ thống.
- Một KTV có tối đa một bút toán chi trả mỗi tuần. Giao dịch ghi bút toán âm, audit và Outbox `ledger.payout_transferred` cùng commit. Số dư dương phát sinh sau lần ghi đó chuyển sang đợt tiếp theo. Nếu số dư vượt mức biểu diễn của một bút toán `Int`, phần còn lại tiếp tục khả dụng ở đợt sau.

### Sự kiện và dữ liệu cũ

- Xác nhận tiền mặt, bút toán và Outbox cùng commit. Worker xử lý phát lại theo `paymentId` cho các giao dịch cũ.
- HC-71 phát phí phải thu tại lúc hủy. Sau khi thu đủ, HC-106 phát `payment.cancellation_fee_confirmed` qua Outbox với `bookingId` là lịch đã hủy, `paymentId` là giao dịch dùng thu phí, `technicianId`, `amount` là phí đã thu, `technicianShare` và `paidAt`. Payments kiểm tra lịch đã hủy, KTV được phân công và phần 80%, rồi chỉ ghi một bút toán trên mỗi lịch đã hủy.
- Tạm dừng ghi thanh toán từ phiên bản cũ trong khi backfill và thay phiên bản API/worker. Migration tách các khoản hoàn cũ đã trừ trực tiếp vào thu nhập gốc dựa trên audit HC-62, giữ nguyên số dư theo từng trạng thái và dừng nếu tổng không đối soát được. Tiền mặt lịch sử dùng `E` đã lưu trong bút toán thu hồi nếu có, hoặc tỷ lệ hoa hồng hiện hành khi chạy migration nếu chưa có snapshot.
- HC-107 phụ trách nạp tiền để trả nợ và hạn mức nhận việc. Giao diện vận hành chi trả thuộc HC-61.

### Hoàn tiền bị cổng từ chối (HC-62)

- Cổng trả HTTP 409 kèm `vnp_ResponseCode = 04`: khoản hoàn chuyển `PENDING → FAILED`, ghi audit và Outbox `refund.failed` cùng transaction, API trả `409 REFUND_NOT_ALLOWED`. Khoản `FAILED` không chiếm hạn mức và được gỡ `disputeId` (lưu trong audit) để khiếu nại đó hoàn lại được bằng `Idempotency-Key` mới.
- Timeout, mất mạng hoặc phản hồi khác (kể cả `97`, `99`): chưa rõ kết quả, giữ `PENDING` để thử lại cùng mã.

### Kiểm thử

Unit kiểm công thức từng khoản, làm tròn, chia từng phần hoàn và mốc đầu tuần. E2E kiểm giao dịch có voucher, xác nhận hoặc tự xác nhận tiền mặt, phí hủy đã thu, thu hồi trước và sau giải ngân, số dư tổng hợp sau chi trả và sau khoản hoàn. E2E kiểm phân quyền, body strict, số dư đã thay đổi, cùng tuần gửi đồng thời và rollback khi Outbox lỗi.
