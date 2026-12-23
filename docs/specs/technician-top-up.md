# HC-107 — Kỹ thuật viên nạp tiền trả nợ hoa hồng

## Mục tiêu và nguồn dữ liệu

Số dư khả dụng là tổng `technician_ledger_entries.amount` có trạng thái `AVAILABLE`. Nợ là phần âm của số dư này. Hạn mức nợ `TECHNICIAN_DEBT_LIMIT_VND` mặc định 300.000đ. Khi số dư **dưới** −300.000đ, sổ cái phát `technician.dispatch_suspended`; khi đã tạm ngưng và số dư trở lại **từ** 0đ, sổ cái phát `technician.dispatch_resumed`. Khoản nợ còn trong khoảng −300.000đ đến −1đ giữ nguyên trạng thái tạm ngưng nếu trước đó đã bị tạm ngưng. Tài khoản vẫn đăng nhập được.

## API

| Phương thức | Đường dẫn                      | Quyền                    | Body                                 | Kết quả                               |
| ----------- | ------------------------------ | ------------------------ | ------------------------------------ | ------------------------------------- |
| POST        | `/api/v1/payments/top-ups`     | TECHNICIAN               | `{ "returnTo": "MOBILE" }` hoặc `{}` | `201 CreateTopUpResponse`             |
| GET         | `/api/v1/payments/top-ups/:id` | TECHNICIAN chủ giao dịch | —                                    | `200 TopUpDetail`                     |
| GET         | `/api/v1/payments/earnings/me` | TECHNICIAN               | —                                    | thêm `dispatchSuspended`, `debtLimit` |

POST bắt buộc `Idempotency-Key`. Số nạp bằng **toàn bộ nợ khả dụng tại thời điểm tạo**, do server tính. Client không được gửi số tiền. `CreateTopUpResponse` gồm `topUpId, status, amount, expiresAt, paymentUrl`. `TopUpDetail` gồm `topUpId, status, amount, paidAt, expiresAt`. Tiền là VND nguyên, thời gian là ISO UTC. `returnTo=MOBILE` đưa trình duyệt về `homecare://technician/earnings`; app đọc kết quả qua GET, không tin tham số return.

Thiếu token trả `401 UNAUTHENTICATED`; sai vai trò trả `403 FORBIDDEN`; đọc giao dịch của người khác trả `404 NOT_FOUND`; thiếu key trả `400 IDEMPOTENCY_KEY_REQUIRED`; body chứa `amount` hoặc trường lạ trả `400 VALIDATION_FAILED`; không có nợ hoặc số nợ vượt giới hạn VND trả `409 PAYMENT_NOT_ALLOWED`. Nếu đã có checkout còn hạn với số nạp cũ nhưng số nợ thay đổi, trả `409 CONFLICT`, yêu cầu đợi checkout cũ hết hạn rồi tạo lại. Checkout hết hạn không được tái sử dụng; GET biểu diễn `EXPIRED` dù job cập nhật trễ.

## Dữ liệu và chống lách

`technician_top_ups` lưu số tiền, mã giao dịch cổng, trạng thái, hạn 15 phút và thời điểm IPN xác nhận. `technician_dispatch_limits` lưu trạng thái và version tăng đơn điệu. `TOP_UP` là bút toán sổ cái dương, `AVAILABLE` ngay sau IPN thành công, với `source_key=technician.top_up_succeeded:<topUpId>` duy nhất. Trang quay về có chữ ký và QueryDR đi chung đường xác nhận với IPN (ADR-0009). Không tạo bút toán từ tham số client hoặc từ kết quả không xác minh được.

IPN phải có HMAC đúng, merchant đúng, mã giao dịch tồn tại, số tiền VNPay đúng 100 lần số tiền đã lưu, checkout `PENDING` hoặc đã hết hạn (khoản đã thu đến muộn vẫn được ghi có một lần), mã phản hồi và trạng thái giao dịch đều `00`. Mỗi callback được lưu log thô đã lọc bỏ chữ ký. Callback lặp trả mã `02` và không ghi lại bút toán, audit hay event. Thay đổi top-up, bút toán, audit, Outbox và trạng thái hạn mức cùng transaction; lỗi Outbox rollback toàn bộ. Mọi thay đổi số dư khả dụng do thu tiền mặt, giải ngân, hoàn tiền, chi trả hoặc nạp tiền đều đối soát hạn mức dưới khóa sổ cái KTV.

## Sự kiện

| Sự kiện                                                         | Payload                                          | Bên nhận                                |
| --------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------- |
| `technician.top_up_created`                                     | `topUpId, technicianId, amount, expiresAt`       | theo dõi giao dịch                      |
| `technician.top_up_succeeded`                                   | `topUpId, technicianId, entryId, amount, paidAt` | thông báo / đối soát                    |
| `technician.dispatch_suspended` / `technician.dispatch_resumed` | `technicianId, version, reason`                  | projection technician; dispatch lọc KTV |

Worker đối soát các số dư âm cũ khi khởi động lần đầu sau khi triển khai. Projection technician bỏ event trùng/cũ theo version. Sự kiện chưa có hồ sơ KTV được thử lại.

## Kiểm thử

E2E kiểm quyền, body strict, key, số nạp do server tính, checkout lặp và hết hạn, IPN sai chữ ký/sai tiền, IPN thành công/lặp, đúng một bút toán, tạm ngưng trong danh sách điều phối rồi xuất hiện lại sau trả hết nợ. Unit kiểm các mốc −300.001đ, −300.000đ, −1đ, 0đ và event version.
