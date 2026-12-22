# Spec — Thanh toán qua cổng thử và tiền mặt

- Module payments · Gói 1 · HC-36 và HC-105
- Liên quan [ADR-0003](../adr/0003-mock-vnpay-gateway.md), [ADR-0009](../adr/0009-thanh-toan-khi-hoan-thanh-va-so-cai-ktv.md), [luồng nghiệp vụ mục 5.6, PAY-6 và PAY-7](luong-nghiep-vu.md#56-thanh-toán-và-hoàn-tất) và [hợp đồng cổng thử](payment-sandbox.md)

## 1. Mục tiêu

Khách trả tổng tiền đã chốt sau khi công việc hoàn thành. Hệ thống ghi nhận khoản thu một lần và hoàn tất lịch từ IPN đã xác thực hoặc khi KTV được gán xác nhận đã thu tiền mặt theo PAY-6.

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

- Theo PAY-7, booking phải ở `WORK_DONE`, chưa `PAID` và có tổng dương theo hợp đồng sandbox. Lệnh tạo khóa booking của khách trước khi đọc giao dịch chờ còn hạn. Các request song song dùng chung lượt đó. Checkout trả `409 PAYMENT_NOT_ALLOWED` sau khi tiền mặt đã ghi nhận thành công.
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

- Cổng trả HTTP 409 kèm `vnp_ResponseCode = 04`: khoản hoàn chuyển `PENDING → FAILED`, ghi audit và Outbox `refund.failed` cùng transaction, API trả `409 REFUND_NOT_ALLOWED`. Khoản `FAILED` không chiếm hạn mức và được gỡ `disputeId` (lưu trong audit) để khiếu nại đó hoàn lại được bằng `Idempotency-Key` mới.
- Timeout, mất mạng hoặc phản hồi khác (kể cả `97`, `99`): chưa rõ kết quả, giữ `PENDING` để thử lại cùng mã.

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
- `invalidCallbacks` là số sự kiện thanh toán có `signatureValid = false` và `createdAt` trong kỳ. HC-128 sẽ bổ sung số liệu giao dịch lệch từ worker đối soát.

## 14. Hai cổng thanh toán (HC-125)

`VNPAY_PROVIDER` chọn một cổng cho cả môi trường (API và worker), theo [ADR-0003](../adr/0003-mock-vnpay-gateway.md). Hai cổng dùng chung cách dựng URL, ký HMAC-SHA512, route IPN và bảng quyết định ở mục 4.

| Giá trị                 | Cổng                                    | Dùng cho                           |
| ----------------------- | --------------------------------------- | ---------------------------------- |
| `mock-vnpay` (mặc định) | `payment-sandbox` của nhóm              | Máy dev, CI, e2e và demo mã QR     |
| `vnpay`                 | Sandbox chính thức của VNPay, API 2.1.0 | Thanh toán thẻ trên môi trường thử |

Khi là `vnpay`:

- Ứng dụng từ chối khởi động ở mọi `NODE_ENV` nếu `VNPAY_TMN_CODE` là `HCDEMO01`, `VNPAY_HASH_SECRET` bắt đầu bằng `dev-` hoặc `stack-local-only`, hay `VNPAY_PAYMENT_URL` không phải HTTPS. Thông báo lỗi chỉ nêu tên biến.
- `vnp_OrderInfo` được bỏ dấu (đ thành d), chỉ giữ chữ, số, khoảng trắng và `. , -`, tối đa 255 ký tự.
- `vnp_IpAddr`: `::ffff:a.b.c.d` đổi thành `a.b.c.d`; địa chỉ rỗng, không hợp lệ hoặc ngắn hơn 7 ký tự (như `::1`) đổi thành `127.0.0.1`.
- Không gửi `vnp_BankCode`: khách chọn thẻ hoặc QR trên trang của VNPay.

### Đổi cổng khi còn phiên chờ

Phiên `PENDING` còn hạn lưu `provider` đã mở nó. Nếu khác cổng đang cấu hình, tạo thanh toán lịch, trả nợ (kể cả nợ dịch vụ dùng lại phiên của lịch) và nạp tiền của KTV trả `409 PAYMENT_NOT_ALLOWED`, không tạo dòng mới và không trả URL. Phiên hết hạn (tối đa 15 phút) thì mở lại được bằng cổng hiện tại.

IPN của phiên mở bởi cổng cũ không còn khớp sau khi đổi (trả `97` hoặc `01`). Vì vậy đổi `VNPAY_PROVIDER` lúc không còn phiên chờ. Giao dịch đã thu bằng cổng cũ cũng không hoàn được qua cổng mới (`409 REFUND_NOT_ALLOWED`).

### Giới hạn hiện tại: hoàn tiền

Đến khi HC-127 gọi API hoàn tiền đúng đặc tả, cổng `vnpay` từ chối mọi khoản hoàn mà không gọi mạng: khoản hoàn đóng ở `FAILED`, không chiếm hạn mức và API trả `409 REFUND_NOT_ALLOWED` như mục 12. Đối soát bằng QueryDR thuộc HC-128.
