# Spec — Thanh toán qua cổng thử và tiền mặt

- Module payments · Gói 1 · HC-36 và HC-105
- Liên quan [ADR-0003](../adr/0003-mock-vnpay-gateway.md), [ADR-0009](../adr/0009-thanh-toan-khi-hoan-thanh-va-so-cai-ktv.md), [luồng nghiệp vụ mục 5.6, PAY-6 và PAY-7](luong-nghiep-vu.md#56-thanh-toán-và-hoàn-tất) và [hợp đồng cổng thử](payment-sandbox.md)

> Đọc tổng quan trước ở [Kiến trúc thanh toán](../architecture/payments.md). Từ 27/12/2026, khoản trả qua cổng được hoàn vào **Ví trong app** ([wallet.md](wallet.md)). Phần hoàn qua cổng và hoàn thủ công ở mục 12 và 14 chỉ còn áp dụng cho khoản hoàn lập trước đó, hoặc khi đặt `REFUND_TO_WALLET=false`.

## 1. Mục tiêu

Khách trả tổng tiền đã chốt sau khi công việc hoàn thành. Hệ thống ghi nhận khoản thu một lần và hoàn tất lịch từ IPN, trang quay về hoặc QueryDR đã xác thực hoặc khi KTV được gán xác nhận đã thu tiền mặt theo PAY-6.

## 2. Phạm vi

- HC-36 gồm tạo và đọc giao dịch, xử lý IPN sandbox, hết hạn sau 15 phút và thử lại. HC-105 cho KTV chốt tiền mặt kiểu COD sau khi thu đủ.
- Các ticket riêng phụ trách mở khiếu nại (HC-63), sổ cái và thu nhập KTV (HC-57/HC-77), hoàn tiền (HC-62), nợ khách (HC-106), màn hình thanh toán (HC-38), cổng VNPay chính thức (HC-125, mục 14) và lưu thẻ.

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

| Method | Path                            | Vai trò                  | Request                                              | Response                                                     | Lỗi                                                                                                                                                           |
| ------ | ------------------------------- | ------------------------ | ---------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/v1/payments`              | CUSTOMER, chính chủ      | `Idempotency-Key`, body strict `{ bookingId: uuid }` | `201` với `paymentId, status, amount, expiresAt, paymentUrl` | `400 IDEMPOTENCY_KEY_REQUIRED` hoặc `VALIDATION_FAILED`, `401 UNAUTHENTICATED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 PAYMENT_NOT_ALLOWED` hoặc xung đột key |
| GET    | `/api/v1/payments/vnpay/ipn`    | Sandbox, xác thực HMAC   | Query VNPay đã ký                                    | `200` với `{ RspCode, Message }`                             | Xem bảng dưới                                                                                                                                                 |
| GET    | `/api/v1/payments/vnpay/return` | Công khai, xác thực HMAC | Query VNPay                                          | 200 HTML                                                     | Trang chung khi không xác minh được                                                                                                                           |
| GET    | `/api/v1/payments/:id`          | CUSTOMER, chính chủ      | UUID của payment                                     | `200` với `bookingId, status, amount, paidAt, expiresAt`     | `400 VALIDATION_FAILED`, `401 UNAUTHENTICATED`, `403 FORBIDDEN`, `404 NOT_FOUND`                                                                              |

API trả số tiền nguyên VND, thời gian ISO 8601 UTC và `paidAt: null` cho lượt chưa thu được tiền. Gửi lại cùng `Idempotency-Key` trả phản hồi đã lưu. Dùng key mới khi mở lượt mới sau khi giao dịch cũ kết thúc.

### Quyết định IPN

Mỗi lần nhận được ghi `PaymentEvent` trước khi tra payment, trong cùng transaction nên lỗi DB rollback cả dòng này. Giao dịch đã thu mà chưa lưu mã của cổng thì không so mã, trả `02`. Lượt thu trùng giữ nguyên trạng thái của nó. Bảng xét theo thứ tự từ trên xuống. Cột mã là phản hồi của merchant, độc lập với `vnp_ResponseCode` của cổng. [Đặc tả VNPay 2.1](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html)

| Điều kiện                                                                                | RspCode | Hiệu lực                                           |
| ---------------------------------------------------------------------------------------- | ------- | -------------------------------------------------- |
| Query không hợp lệ, trùng trường hoặc mã merchant sai                                    | `99`    | Chỉ ghi lần gửi                                    |
| Chữ ký sai                                                                               | `97`    | Ghi `signatureValid=false`                         |
| Không tìm thấy `txnRef` của cổng                                                         | `01`    | Chỉ ghi lần gửi                                    |
| `vnp_Amount` khác `Payment.amount × 100`                                                 | `04`    | Ghi sai lệch `AMOUNT`                              |
| Một trong hai mã cổng là `07`, hoặc `vnp_TransactionStatus` là `04`                      | `00`    | Ghi `REVIEW`, không đổi trạng thái                 |
| Đã thất bại hoặc hủy, cổng báo thành công                                                | `00`    | Ghi `REVIEW`, không đổi trạng thái                 |
| Đã thành công hoặc hoàn tiền, cổng báo thành công với `vnp_TransactionNo` khác mã đã lưu | `02`    | Ghi `DOUBLE_PAYMENT`, không đổi trạng thái         |
| Các trường hợp còn lại của giao dịch đã thành công, hoàn tiền, thất bại hoặc hủy         | `02`    | Không lặp audit hay outbox                         |
| Cổng báo thành công nhưng lịch hoặc nợ đã được trả qua khoản khác                        | `02`    | Ghi `DOUBLE_PAYMENT` để admin hoàn thủ công        |
| Đã tới hạn hoặc `EXPIRED`, cổng không báo thành công                                     | `02`    | Không đổi trạng thái                               |
| Cả `vnp_ResponseCode` và `vnp_TransactionStatus` là `00`                                 | `00`    | Payment `SUCCEEDED`, booking `COMPLETED` và `PAID` |
| `vnp_ResponseCode=24`                                                                    | `00`    | Payment `CANCELLED`, giữ booking `WORK_DONE`       |
| Kết quả cổng còn lại                                                                     | `00`    | Payment `FAILED`, giữ booking `WORK_DONE`          |
| Giao dịch DB lỗi                                                                         | `99`    | Rollback toàn bộ lần ghi để cổng thử lại           |

## 5. Dữ liệu

Dùng `Payment` và `PaymentEvent` hiện có. Với cổng, `txnRef` là 24 ký tự hex viết hoa, duy nhất theo ràng buộc DB và vừa trường mục đích VietQR. Quyền đọc dựa trên chủ booking qua BookingQueryService. Payload IPN lưu các trường đối chiếu đã lọc và cờ xác thực. Chữ ký không được lưu vào nhật ký. Khoản thu qua cổng thành công ghi `paidAt` theo đồng hồ server và lưu `vnp_TransactionNo`.

## 6. Quy tắc nghiệp vụ và chống bypass

- Theo PAY-7, booking phải ở `WORK_DONE`, chưa `PAID` và có tổng dương theo hợp đồng sandbox. Lệnh tạo khóa booking của khách trước khi đọc giao dịch chờ còn hạn. Các request song song dùng chung lượt đó. Checkout trả `409 PAYMENT_NOT_ALLOWED` sau khi tiền mặt đã ghi nhận thành công.
- IPN hợp lệ khóa booking rồi khóa payment theo cùng thứ tự với luồng tạo. Thành công cập nhật trạng thái, lịch sử booking, audit và outbox trong một transaction theo ADR-0009.
- HC-126 dùng `VNPAY_RETURN_URL` để xác minh kết quả và trả HTML. Sau khi quay về, app đọc trạng thái qua API có kiểm tra quyền sở hữu.
- Lượt trả hết hiệu lực đúng 15 phút sau khi tạo. Worker lấy hạn tuyệt đối từ sự kiện đã commit và đặt job Redis `payment.expire`. Job chỉ đổi `PENDING` đã tới hạn thành `EXPIRED` và ghi audit một lần. Booking tiếp tục ở `WORK_DONE` để khách mở lượt mới. Xác nhận đã trừ đúng tiền vẫn được ghi nhận sau hạn cho cả `PENDING` và `EXPIRED` nếu chưa trả. Khoản nạp muộn cũng được ghi có đúng một lần.
- Khi chạy sandbox, đặt `SANDBOX_TMN_CODE` và `SANDBOX_HASH_SECRET` trùng với `VNPAY_TMN_CODE` và `VNPAY_HASH_SECRET`. Đặt `SANDBOX_IPN_URL` tới route IPN mà sandbox truy cập được. `VNPAY_PAYMENT_URL` mặc định trỏ tới sandbox cổng 4100. Đặt `VNPAY_RETURN_URL` tới trang hiển thị. Trên môi trường deploy, cấu hình `VNPAY_HASH_SECRET` dưới dạng secret và các giá trị merchant/URL trong GitHub environment variables.

## 7. Event

- `payment.created` gồm `paymentId, bookingId, amount, expiresAt`. Worker dùng `paymentId` làm khóa job ổn định để relay gửi lại vẫn chỉ đặt một job.
- `payment.succeeded` gồm `paymentId, bookingId, amount, paidAt`. Booking đã hoàn tất trong transaction xác nhận khoản thu trước khi relay phát sự kiện.

## 8. Kiểm thử

- Unit kiểm thứ tự quyết định IPN, gửi lặp, mốc hết hạn tuyệt đối, hủy và thất bại.
- E2E kiểm quyền và hợp đồng API, tạo song song, ký giống sandbox, phản hồi IPN lỗi, hai IPN thành công đồng thời, rollback, và tạo lại sau khi processor hết hạn một lần.

## 9. Trang quay về (HC-126)

Với `vnpay`, cả ba loại checkout luôn ký `VNPAY_RETURN_URL=https://<DOMAIN>/api/v1/payments/vnpay/return`, kể cả khi chọn MOBILE. Với `mock-vnpay`, MOBILE vẫn dùng `homecare://`. API ghi sự kiện `return`, kiểm chữ ký, merchant và mã giao dịch như IPN. Tham số trùng hoặc ngoài nhóm `vnp_`, chữ ký sai và mã lạ chỉ nhận trang chung, không có liên kết.

HTML báo đã thanh toán, chưa thành công hoặc đang xác nhận. Trang dùng meta refresh và nút quay lại app theo mã lịch, mã nợ hoặc màn thu nhập KTV từ bản ghi đã xác minh. Không chèn query, script hay tài nguyên ngoài. Trình duyệt nhận CSP nghiêm ngặt, `no-store` và `no-referrer`. Lỗi transaction trả trang đang xác nhận để IPN hoặc worker có thể thử lại.

## 10. Tiền mặt kiểu COD (HC-105, PAY-6)

Khi lịch ở **WORK_DONE / UNPAID**, KTV được gán xác nhận đã nhận đủ tổng **T** từ Booking.total, kể cả T = 0. Hệ thống tạo Payment CASH ở trạng thái SUCCEEDED, dùng cùng mốc hiện tại cho paidAt và expiresAt. Khách nhận thông báo, còn quyền xác nhận khoản thu thuộc KTV được gán.

### API

| Method | Path                                              | Quyền        | Body                  | Thành công                 |
| ------ | ------------------------------------------------- | ------------ | --------------------- | -------------------------- |
| POST   | `/api/v1/payments/cash/collected`                 | KTV được gán | `{ bookingId: uuid }` | `201`                      |
| GET    | `/api/v1/payments/bookings/:bookingId/collection` | KTV được gán |                       | `200 TechnicianCollection` |

POST yêu cầu JWT và Idempotency-Key, body strict. Phản hồi gồm paymentId, bookingId, status, amount, paidAt, expiresAt. Số tiền là VND nguyên, thời gian ISO 8601 UTC. Khách đọc giao dịch của lịch qua GET /api/v1/payments/booking/:bookingId hoặc đọc chi tiết qua GET /api/v1/payments/:id.

Thiếu JWT trả 401 UNAUTHENTICATED. Sai vai trò trả 403 FORBIDDEN, KTV khác hoặc lịch không tồn tại trả 404 NOT_FOUND. Thiếu hoặc sai key trả 400 IDEMPOTENCY_KEY_REQUIRED, sai body trả 400 VALIDATION_FAILED. Lịch chưa WORK_DONE, đã trả bằng phương thức khác, đã báo nợ dịch vụ hoặc có lượt cổng còn hạn trả 409 PAYMENT_NOT_ALLOWED. Hết hạn cổng thì có thể thu ngay, kể cả khi job cổng chưa cập nhật trạng thái. Sau khi chốt tiền mặt, khách mở cổng trả 409. Route POST /api/v1/payments/cash/confirm đã gỡ và trả 404.

### Trạng thái thu tiền cho KTV

GET collection trả bookingId, total, state, method, expiresAt, paidAt. Total luôn lấy từ lịch. Lịch của KTV khác trả 404, UUID lỗi trả 400.

| Ưu tiên | Trạng thái        | Điều kiện                                 | Phương thức                     | Thời gian                   |
| ------- | ----------------- | ----------------------------------------- | ------------------------------- | --------------------------- |
| 1       | `PAID`            | Lịch đã PAID                              | Phương thức khoản đã trả nếu có | paidAt nếu có               |
| 2       | `NOT_READY`       | Lịch chưa trả tiền và khác WORK_DONE      | null                            |                             |
| 3       | `DEBT_REPORTED`   | Lịch chưa trả tiền và đã thành nợ dịch vụ | null                            |                             |
| 4       | `GATEWAY_PENDING` | Lượt qua cổng chờ thanh toán còn hạn      | GATEWAY                         | expiresAt của lượt qua cổng |
| 5       | `READY`           | Lịch có thể thu tiền mặt                  | null                            |                             |

Các trường thời gian còn lại có giá trị null. Server kiểm lại quyền và trạng thái trong giao dịch ghi.

### Giao dịch và dữ liệu cũ

- API khóa booking theo KTV được gán rồi tìm khoản CASH SUCCEEDED trước khi xét WORK_DONE. Yêu cầu lặp cùng key, key mới hoặc đến đồng thời chỉ ghi một khoản; lệnh cùng key đến khi lệnh trước chưa xong nhận `409 IDEMPOTENCY_IN_PROGRESS` và app gửi lại.
- Cùng một transaction, API tạo khoản thu, chuyển trạng thái lịch sang COMPLETED / PAID với actor SYSTEM, ghi lịch sử, ghi đúng một bút toán CASH_SETTLEMENT = E − T và ghi audit với actor KTV cùng Outbox. Ví dụ T = 215.000 đ và E = 160.000 đ thì bút toán là −55.000 đ. Lỗi ghi sổ hoàn tác cả transaction.
- Migration 20261220110000_void_legacy_cash chuyển CASH PENDING hoặc FAILED sang CANCELLED. Khi vẫn đủ điều kiện, KTV có thể thu lại hoặc khách có thể mở cổng. IPN và job hết hạn chỉ xử lý GATEWAY.

### Hợp đồng sự kiện

| Sự kiện                  | Payload                                            | Bên nhận                                                                      |
| ------------------------ | -------------------------------------------------- | ----------------------------------------------------------------------------- |
| `payment.cash_collected` | paymentId, bookingId, customerId, amount           | Thông báo đã thu cho khách chính chủ. Xem [spec thông báo](notifications.md). |
| `payment.cash_confirmed` | paymentId, bookingId, technicianId, amount, paidAt | Sổ cái HC-77 dùng paymentId để chống ghi lặp khi Outbox phát lại.             |

E2E kiểm quyền, giao dịch đồng thời, gửi lại cùng key và key mới, rollback khi ghi sổ lỗi, xung đột với cổng, lịch tổng 0 đ và khả năng thanh toán sau khi chuyển dữ liệu cũ.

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
| `CASH_SETTLEMENT`  | KTV được gán xác nhận đã thu đủ tiền mặt                                        | `E − T`, khả dụng ngay. Sàn có thể nợ KTV nếu voucher làm `T < E`.                          |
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

- Cổng trả lời **có chữ ký đúng** với `vnp_ResponseCode` `04`, `13`, `91`, `93`, `95` hoặc `vnp_TransactionStatus = 09`: khoản hoàn chuyển `PENDING → FAILED`, ghi audit và Outbox `refund.failed` cùng transaction, API trả `409 REFUND_NOT_ALLOWED`. Khoản `FAILED` không chiếm hạn mức và được gỡ `disputeId` (lưu trong audit) để khiếu nại đó hoàn lại được bằng `Idempotency-Key` mới.
- Timeout, mất mạng, lỗi HTTP, phản hồi không chữ ký hoặc sai chữ ký và mọi mã khác (`02`, `03`, `94`, `97`, `98`, `99`): chưa rõ kết quả, API trả `503 DEPENDENCY_UNAVAILABLE`, khoản giữ `PENDING`. Admin gửi lại cùng `Idempotency-Key` thì cổng nhận đúng `vnp_RequestId` cũ.

### Hoàn thủ công khi cổng không xác nhận (HC-127)

Khoản hoàn `PENDING` chiếm hạn mức cho đến khi có kết quả. Nếu cổng không bao giờ trả lời, admin chuyển khoản trả khách theo hai bước: **nhận xử lý** để khóa đường qua cổng, chuyển khoản, rồi **xác nhận** kèm mã chuyển khoản.

| Method | Path                                          | Quyền | Body                  | Thành công                                  |
| ------ | --------------------------------------------- | ----- | --------------------- | ------------------------------------------- |
| GET    | `/api/v1/payments/refunds/pending`            | ADMIN |                       | `200`, tối đa 100 khoản, chờ lâu nhất trước |
| POST   | `/api/v1/payments/refunds/:id/manual/claim`   | ADMIN |                       | `200`, khoản hoàn kèm `manualClaim`         |
| POST   | `/api/v1/payments/refunds/:id/manual/release` | ADMIN | `{ note, claimedAt }` | `200`, khoản hoàn với `manualClaim = null`  |
| POST   | `/api/v1/payments/refunds/:id/manual`         | ADMIN | `{ reference, note }` | `201`, `destination = BANK_TRANSFER`        |

`manualClaim` là `{ adminId, claimedAt }` hoặc `null`, có trong cả danh sách chờ và hai thao tác nhận, bỏ nhận.

**Luật**

- **R1. Một khoản chỉ đi một đường.** Khi đã có người nhận xử lý, mọi lần hoàn qua cổng của khoản đó (admin gửi lại, admin giải quyết khiếu nại) trả `503 DEPENDENCY_UNAVAILABLE`, không gọi cổng và giữ `PENDING`. Dùng `503` vì kết quả vẫn chưa chốt: mã `4xx` làm module khiếu nại hiểu là hoàn thất bại và gỡ quyết định.
- **R2. Không nhận khi lệnh qua cổng có thể còn chạy.** Mỗi lần gọi cổng ghi `gateway_requested_at` dưới khóa trước khi gửi. Nhận xử lý cần lần gửi gần nhất (hoặc lúc tạo khoản hoàn, nếu chưa gửi lần nào) đã qua ít nhất 1 phút, nếu không trả `409 CONFLICT`. Lệnh đã ghi mốc mà quá 30 giây chưa gửi được (tiến trình bị treo) thì bỏ, trả `503 DEPENDENCY_UNAVAILABLE`.
- **R3. Một người nhận.** Khoản đã có admin khác nhận trả `409 CONFLICT`. Chính người đó gọi lại nhận cùng kết quả, giữ nguyên `claimedAt`, không ghi audit lần hai.
- **R4. Chỉ người đã nhận được xác nhận.** Chưa ai nhận trả `409 REFUND_NOT_ALLOWED`, người khác nhận trả `409 CONFLICT`. Số tiền lấy từ khoản hoàn đã lưu.
- **R5. Mã chuyển khoản dùng một lần.** Mã đã dùng cho khoản khác trả `409 CONFLICT` (DB chặn trùng). Gửi lại đúng mã của khoản đã xác nhận trả kết quả cũ, không ghi thêm gì.
- **R6. Bỏ nhận xử lý** mở lại đường qua cổng. Mọi admin đều làm được để khoản không kẹt khi người nhận vắng, bắt buộc có lý do. `claimedAt` là giờ nhận admin đang thấy trong danh sách; khác lượt nhận hiện tại thì trả `409 CONFLICT`, để lệnh gửi lại muộn không xóa lượt nhận của người đến sau. Trước khi bỏ nhận phải chắc chắn chưa ai chuyển khoản, hệ thống không tự biết điều này.
- **Thứ tự xét, dưới khóa:** không có khoản hoàn `404 NOT_FOUND` → giao dịch tiền mặt `409 REFUND_NOT_ALLOWED` → (chỉ khi xác nhận) khoản đã xong bằng đúng mã này thì trả kết quả cũ, kể cả khi admin khác gửi bằng `note` hoặc `Idempotency-Key` mới (dùng lại khóa cũ với nội dung khác vẫn là `409 IDEMPOTENCY_KEY_REUSED` như mọi route) → khoản không còn `PENDING` `409 REFUND_NOT_ALLOWED` → luật về người nhận (R3, R4, R6) → mốc 1 phút (R2). Người đang giữ gọi lại nhận vẫn được dù chưa qua mốc.
- Bỏ nhận khoản chưa ai nhận trả `409 REFUND_NOT_ALLOWED`, không ghi audit. Người nhận và giờ nhận được giữ lại sau khi xác nhận để tra cứu.
- Mã chuyển khoản phân biệt hoa thường và duy nhất trên toàn hệ thống. Khoản đã xong mà gửi mã khác trả `409 REFUND_NOT_ALLOWED`.
- **Cổng trả lời muộn** (chỉ xảy ra khi tiến trình bị treo lâu hơn 1 phút sau lúc gửi):
  - Báo đã hoàn, khoản còn `PENDING`: ghi `SUCCEEDED` theo đường cổng, kể cả khi đang có người nhận. Xác nhận thủ công sau đó trả `409 REFUND_NOT_ALLOWED`.
  - Báo đã hoàn, khoản đã đóng bằng kết quả khác: giữ kết quả cũ và ghi audit `refund.gateway_conflict` để admin đối soát, vì khách có thể đã nhận tiền hai lần.
  - Báo từ chối khi đang có người nhận hoặc khi đã có lượt gửi mới hơn: giữ `PENDING`, trả `503 DEPENDENCY_UNAVAILABLE`. Chỉ câu trả lời của lượt gửi gần nhất được đóng khoản.
- **Giới hạn đã biết:** hệ thống không biết admin đã chuyển khoản hay chưa cho tới khi xác nhận, nên admin xem lại danh sách chờ ngay trước khi chuyển. Người nhận đã chuyển khoản nhưng mất quyền trước khi xác nhận thì hiện chưa có thao tác chuyển giao.
- Xác nhận yêu cầu `Idempotency-Key`. Nhận và bỏ nhận không tạo tiền nên không cần. `reference` gồm 4–64 ký tự chữ, số, `.`, `_`, `-`; `note` là lý do.
- Xác nhận cho kết quả giống hoàn qua cổng (sổ cái, trạng thái payment, `refund.succeeded`), thêm audit `refund.manually_confirmed`. Nhận và bỏ nhận ghi audit `refund.manual_claimed`, `refund.manual_released` cùng transaction.
- Trước khi chuyển khoản, admin kiểm tra với cổng rằng khoản hoàn chưa được thực hiện. Hệ thống tin mã chuyển khoản do admin nhập.
- Khiếu nại đang chờ khoản hoàn này được đóng bằng cách gửi lại quyết định hoàn tiền sau khi đã xác nhận: payments trả kết quả đã có, không hoàn thêm.

### Kiểm thử

Unit kiểm công thức từng khoản, làm tròn, chia từng phần hoàn và mốc đầu tuần. E2E kiểm giao dịch có voucher, KTV xác nhận thu tiền mặt, phí hủy đã thu, thu hồi trước và sau giải ngân, số dư tổng hợp sau chi trả và sau khoản hoàn. E2E kiểm phân quyền, body strict, số dư đã thay đổi, cùng tuần gửi đồng thời và rollback khi Outbox lỗi.

## 13. Tổng hợp tài chính cho admin (HC-130)

`GET /api/v1/payments/finance/summary?from=&to=` yêu cầu JWT vai trò `ADMIN`. Hai mốc ISO 8601 xác định khoảng `[from, to)`, với `to > from` và độ dài tối đa 366 ngày. Khoảng sai trả `400 VALIDATION_FAILED`. Phản hồi giữ nguyên hai mốc, trả tiền theo số nguyên VND và ghi thời điểm tạo tại `generatedAt`. Toàn bộ chỉ số đọc từ cùng một snapshot.

- `from` và `to` chấp nhận hậu tố UTC `Z` hoặc độ lệch múi giờ như `+07:00`. Các mốc biểu diễn cùng thời điểm cho cùng một kỳ báo cáo.

- `collected` gồm tổng tiền, tiền qua cổng, tiền mặt và số giao dịch `SUCCEEDED` hoặc `REFUNDED` có `paidAt` trong kỳ. Tính cả tiền lịch và lượt trả nợ, loại khoản nạp của KTV.
- `refunded` gồm tổng tiền và số khoản hoàn `SUCCEEDED` có `succeededAt` trong kỳ.
- `technicianShare` tính bút toán ở mọi trạng thái. Cộng `EARNING.amount`, `CASH_SETTLEMENT.originalAmount` và `CANCELLATION_FEE.amount` theo `paidAt` của giao dịch liên kết. Cộng `REFUND_RECOVERY.amount` (giá trị âm) theo `succeededAt` của khoản hoàn liên kết qua `sourceKey`. Cả hai mốc đều được xét trong kỳ `[from, to)`.
- `platformCommission` bằng `collected.total` trừ `refunded.total` và `technicianShare`.
- `payoutsPending` gồm tổng số dư `AVAILABLE` dương và số KTV có số dư đó tại thời điểm báo cáo, sau khi loại KTV đã được chi trong tuần hiện tại theo giờ Việt Nam.
- `technicianDebt` gồm tổng trị tuyệt đối của số dư `AVAILABLE` âm và số KTV có số dư âm tại thời điểm báo cáo.
- `customerDebt` gồm tổng tiền và số khoản nợ `OPEN` tại thời điểm báo cáo.
- `invalidCallbacks` là số sự kiện thanh toán có `signatureValid = false` và `createdAt` trong kỳ.
- `mismatched` đếm số sai lệch ghi nhận lần đầu trong kỳ, gồm cả lượt nạp, theo mục 15.

## 14. Hai cổng thanh toán (HC-125)

`VNPAY_PROVIDER` chọn một cổng cho cả môi trường (API và worker), theo [ADR-0003](../adr/0003-mock-vnpay-gateway.md). Hai cổng dùng chung cách dựng URL, ký HMAC-SHA512, route IPN và bảng quyết định ở mục 4.

| Giá trị                 | Cổng                                    | Dùng cho                           |
| ----------------------- | --------------------------------------- | ---------------------------------- |
| `mock-vnpay` (mặc định) | `payment-sandbox` của nhóm              | Máy dev, CI, e2e và demo mã QR     |
| `vnpay`                 | Sandbox chính thức của VNPay, API 2.1.0 | Thanh toán thẻ trên môi trường thử |

Khi là `vnpay`:

- Ứng dụng từ chối khởi động ở mọi `NODE_ENV` nếu `VNPAY_TMN_CODE` là `HCDEMO01`, `VNPAY_HASH_SECRET` bắt đầu bằng `dev-` hoặc `stack-local-only`, hay `VNPAY_PAYMENT_URL` hoặc `VNPAY_RETURN_URL` không phải HTTPS. Thông báo lỗi chỉ nêu tên biến.
- `vnp_OrderInfo` được bỏ dấu (đ thành d), chỉ giữ chữ, số, khoảng trắng và `. , -`, tối đa 255 ký tự.
- `vnp_IpAddr`: `::ffff:a.b.c.d` đổi thành `a.b.c.d`; địa chỉ rỗng, không hợp lệ hoặc ngắn hơn 7 ký tự (như `::1`) đổi thành `127.0.0.1`.
- Không gửi `vnp_BankCode`: khách chọn thẻ hoặc QR trên trang của VNPay.

### Đổi cổng khi còn phiên chờ

Phiên `PENDING` còn hạn lưu `provider` đã mở nó. Nếu khác cổng đang cấu hình, tạo thanh toán lịch, trả nợ (kể cả nợ dịch vụ dùng lại phiên của lịch) và nạp tiền của KTV trả `409 PAYMENT_NOT_ALLOWED`, không tạo dòng mới và không trả URL. Phiên hết hạn (tối đa 15 phút) thì mở lại được bằng cổng hiện tại.

IPN của phiên mở bởi cổng cũ không còn khớp sau khi đổi (trả `97` hoặc `01`). Vì vậy đổi `VNPAY_PROVIDER` lúc không còn phiên chờ. Giao dịch đã thu bằng cổng cũ cũng không hoàn được qua cổng mới: khoản hoàn mới trả `409 REFUND_NOT_ALLOWED`, khoản đang `PENDING` trả `503 DEPENDENCY_UNAVAILABLE` và giữ nguyên vì có thể đã gửi sang cổng cũ. Gửi lại đúng `Idempotency-Key` đã mở phiên thì vẫn nhận phản hồi cũ kèm URL của cổng cũ.

Với `VNPAY_PROVIDER=vnpay`, API không khởi động nếu `VNPAY_RETURN_URL` không phải HTTPS hoặc không trỏ đúng đường dẫn `/api/v1/payments/vnpay/return` (so đúng từng ký tự, không có `/` ở cuối). Thông báo lỗi chỉ nêu tên biến. Cổng mock không bị ràng buộc này.

Ngoại lệ khi chạy thử trên máy: ngoài production và `VNPAY_PAYMENT_URL` là `sandbox.vnpayment.vn` thì `VNPAY_RETURN_URL` được dùng `http://localhost` hoặc `http://127.0.0.1`, và được bật `DEMO_TOOLS`, vì sandbox chỉ nhận thẻ thử. IPN không gọi tới localhost được nên kết quả lấy từ lượt quay về có chữ ký, còn lại do đối soát (mục 15).

### Hoàn tiền và truy vấn giao dịch (HC-127, HC-128)

Cả hai cổng dùng một giao thức VNPay 2.1.0: `POST` JSON tới `/merchant_webapi/api/transaction`, chữ ký HMAC-SHA512 trên các trường nối bằng `|` (thứ tự ở `packages/shared/src/vnpay-transaction.ts`). Địa chỉ là `VNPAY_REFUND_URL` nếu đặt (dùng cho cả hai lệnh), nếu không lấy máy chủ của `VNPAY_PAYMENT_URL`. Mỗi lần gọi chờ tối đa 10 giây.

Hoàn tiền: `vnp_RequestId` là UUID khoản hoàn bỏ gạch nối; `vnp_TransactionType` là `02` khi hoàn đúng toàn bộ số đã thu, còn lại `03`; `vnp_TransactionDate` là thời điểm tạo giao dịch thanh toán; `vnp_CreateBy` lấy từ id admin. Thành công khi chữ ký đúng, mã `00`, đúng merchant, mã giao dịch, số tiền và `vnp_TransactionStatus` là `00`, `05` hoặc `06`. Từ chối và chưa rõ theo mục 12.

Truy vấn (`queryTransaction`, không ném lỗi): chỉ tin câu trả lời có chữ ký đúng, đúng merchant và mã giao dịch.

| Câu trả lời                                                                     | Kết quả                                            |
| ------------------------------------------------------------------------------- | -------------------------------------------------- |
| mã `00`, loại `01`, trạng thái `00`                                             | `paid` kèm số tiền cổng báo (service tự đối chiếu) |
| mã `00`, trạng thái `07` hoặc `04`                                              | `review`                                           |
| mã `91`, hoặc mã `00` với trạng thái `01`/`02`                                  | `not_paid`                                         |
| mọi trường hợp khác, kể cả `99` không chữ ký của sandbox chính thức và lỗi mạng | `unknown`                                          |

Giới hạn đã biết: ngày 22/12/2026 sandbox chính thức trả QueryDR bằng `99` không chữ ký cho giao dịch đã thu. Lệnh hoàn tiền chưa được thử trên sandbox này; nếu nhận câu trả lời tương tự, khoản hoàn sẽ ở `PENDING` và vẫn chiếm hạn mức.

## 15. Đối soát (HC-128)

- Chỉ worker đặt job `payment.reconcile` vào queue `payments-reconcile`. Mỗi khoảng `PAYMENT_RECONCILE_INTERVAL_MS` (mặc định 60000, tối thiểu 5000) dùng chung một jobId giữa các replica.
- Mỗi lượt quét lấy tối đa 50 giao dịch cổng và khoản nạp của provider hiện tại, trạng thái `PENDING` hoặc `EXPIRED`, tuổi từ 1 phút đến 24 giờ. Ưu tiên lượt chưa hỏi rồi lượt có `last_queried_at` cũ nhất. Mỗi lượt cách nhau ít nhất 5 phút (VNPay trả mã 94 nếu hỏi sớm hơn), sau một giờ chỉ hỏi tối đa một lần mỗi giờ. Lượt đã ghi `DOUBLE_PAYMENT` không hỏi lại.
- Gọi QueryDR ngoài transaction. Kết quả đã thu và cần kiểm tra đi qua cùng quy tắc với IPN. Chưa thu, chưa rõ (gồm mã 99 thiếu chữ ký) hoặc lỗi mạng giữ nguyên trạng thái và tiếp tục lô. Chỉ job hết hạn chuyển sang `EXPIRED`. Log và `payment_reconcile_total` đếm theo kết quả, không chứa query.
- Bảng `payment_mismatches` lưu lần đầu theo loại sai lệch, loại và ID giao dịch, mã giao dịch cổng. Lưu số tiền dự kiến và nhận được (VND), provider, nguồn và thời điểm. Không lưu chữ ký hoặc payload. Admin xử lý thu trùng thủ công.
- `GET /api/v1/payments/mismatches?limit=50` trả mảng mới nhất trước. Chỉ ADMIN (401 khi thiếu JWT, 403 nếu sai vai trò). Chỉ nhận `limit` nguyên từ 1 đến 100, mặc định 50. Tham số sai trả 400 `VALIDATION_FAILED`.

## 16. Trên app khách

- Tab Thanh toán liệt kê lịch ở `WORK_DONE` chưa trả. Khách xem tiền dịch vụ, phí, giảm giá và tổng `T` từ server; hai cách trả cùng một giá.
- **Thẻ:** `POST /payments` với `returnTo: "MOBILE"` rồi mở trang cổng trong trình duyệt của app. Quay về hoặc đóng trình duyệt thì app đọc lại trạng thái từ API; liên kết `homecare://` chỉ để điều hướng, không xác nhận thanh toán. Lượt trả hết hạn, bị hủy hoặc thất bại thì mở lượt mới.
- **Tiền mặt:** app hiện số tiền cần đưa. Thợ xác nhận xong thì màn tự chuyển sang đã trả (tải lại mỗi 5 giây), có nút "Báo sai thông tin" mở chat hỗ trợ.
- `GET /payments/booking/:bookingId` trả giao dịch mới nhất của chính chủ, hoặc `null`.

## 17. Công nợ trên app

- **Khách:** đặt lịch mà bị `CUSTOMER_DEBT_OVERDUE` thì app giữ thông tin đã điền, hiện tổng nợ và nút trả ngay. `GET /payments/debts/me`, `POST /payments/debts/:id/checkout`. Trả xong khách tự kiểm lại giá và đặt lại.
- **Thợ:** cảnh báo từ 80% hạn mức; có bị tạm ngưng hay không lấy từ `dispatchSuspended`. `POST /payments/top-ups`: server tính số cần nạp. `GET /payments/debts/reportable` và `POST /payments/debts/uncollected` để báo chưa thu được sau 24 giờ.
- App không gửi số tiền. Mỗi lệnh có `Idempotency-Key` riêng, giữ lại khi mất mạng.
