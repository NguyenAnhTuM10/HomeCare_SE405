# Spec — Cổng thanh toán thử HomeCare

- Module `payment-sandbox` · Gói 1 · Phạm vi HC-19, HC-80, HC-127 và phần cổng của HC-128.
- Liên quan [ADR-0003](../adr/0003-mock-vnpay-gateway.md), [ADR-0009](../adr/0009-thanh-toan-khi-hoan-thanh-va-so-cai-ktv.md), [luồng nghiệp vụ mục 5.6](luong-nghiep-vu.md#56-thanh-toán-và-hoàn-tất) và HC-36.

## 1. Mục tiêu

Cho nhóm demo thanh toán ATM và VietQR với tài khoản giả, OTP và thông báo IPN có chữ ký. Có thể tái hiện giao dịch thành công, bị từ chối, bị hủy, IPN lặp, trễ và sai chữ ký. Trình duyệt nhập số thẻ trực tiếp tại cổng thử.

## 2. Phạm vi

- Trong phạm vi gồm cổng HTTP độc lập, xác minh URL VNPay 2.1, thẻ thử, QR động, IPN, URL quay về, API truy vấn (`querydr`) và hoàn tiền (`refund`) và helper chữ ký dùng chung.
- Ngoài phạm vi gồm API thanh toán HC-36, màn hình HomeCare HC-38, nghiệp vụ hoàn tiền HC-62, lưu thẻ HC-74 và thay đổi Prisma.

## 3. Luồng người dùng

1. Khi công việc ở `WORK_DONE`, HomeCare lấy tổng đã tính ở server và mở URL thanh toán đã ký. Sandbox xác minh chữ ký và hiển thị số tiền, nội dung, mã giao dịch cùng hai tab.
2. Với ATM, khách nhập thẻ thử rồi xác thực OTP nếu được chấp nhận. Khách chọn kịch bản IPN và bấm **Gửi kết quả và quay về HomeCare** trên trang kết quả. Nút **Hủy giao dịch** chốt mã `24` ở các bước trước khi gửi IPN.
3. Với VietQR, khách xem mã cho đúng tổng tiền, chọn kịch bản IPN rồi bấm **Ngân hàng báo đã nhận đủ tiền** hoặc **Chuyển thiếu tiền**. Hai nút giả lập thông báo ngân hàng ngay.
4. Sandbox chốt kết quả, **lưu xuống đĩa**, rồi gửi IPN và ghi mã phản hồi merchant. Sau các lượt gửi, trình duyệt nhận `302` tới `vnp_ReturnUrl`.

```mermaid
sequenceDiagram
    participant Web as Trình duyệt
    participant Sandbox as Cổng giả lập
    participant API as Merchant HC-36
    API-->>Web: URL đã ký từ tổng VND
    Web->>Sandbox: Mở URL thanh toán
    Sandbox-->>Web: Trang ATM và VietQR
    Web->>Sandbox: Xác nhận kết quả hoặc hủy
    Sandbox->>API: GET IPN đã ký
    API-->>Sandbox: RspCode, Message
    Sandbox-->>Web: 302 về URL đã ký
```

| Thẻ thử             | Chủ thẻ      | Phát hành | Kết quả              |
| ------------------- | ------------ | --------- | -------------------- |
| 9704198526191432198 | NGUYEN VAN A | 07/15     | Yêu cầu OTP `123456` |
| 9704195798459170488 | NGUYEN VAN A | 07/15     | Từ chối, mã `51`     |

OTP sai có hai lượt thử lại. Lượt sai thứ ba chốt mã `79`. Khi khách chọn hủy ở trang kết quả hoặc tab QR, sandbox dùng kịch bản IPN đang được chọn. Các bước còn lại gửi IPN hủy theo kịch bản mặc định.

## 4. API (hợp đồng)

| Method | Path                               | Vai trò              | Request                                           | Response                                       | Lỗi                                                                |
| ------ | ---------------------------------- | -------------------- | ------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------ |
| GET    | `/`                                | Trang giới thiệu     | —                                                 | `200` HTML                                     | —                                                                  |
| GET    | `/paymentv2/vpcpay.html`           | Mở checkout          | Query VNPay đã ký                                 | `200` HTML hoặc `302` nếu đã chốt              | `400` Chữ ký không hợp lệ hoặc đã hết hạn                          |
| GET    | `/checkout/:id?method=qr`          | Xem bước hiện tại    | Mã phiên ngẫu nhiên, tham số tùy chọn chọn tab QR | `200` HTML hoặc `302` nếu đã chốt              | `404` Phiên không tồn tại                                          |
| POST   | `/checkout/:id`                    | Gửi biểu mẫu         | Form URL-encoded, `action` và trường theo bước    | `303` sang bước kế tiếp hoặc `302` về HomeCare | `400` Form sai, `404` Phiên không tồn tại, `409` Thao tác sai bước |
| GET    | `SANDBOX_IPN_URL`                  | Sandbox gọi merchant | Query kết quả có chữ ký                           | JSON `RspCode` và `Message` từ merchant        | Sandbox ghi kết quả của lần gửi                                    |
| POST   | `/merchant_webapi/api/transaction` | HomeCare gọi cổng    | JSON `querydr` hoặc `refund` có chữ ký (mục 4.1)  | `200` JSON có chữ ký                           | Mã lỗi nằm trong `vnp_ResponseCode`; `405` sai phương thức         |

Các tham số bắt buộc khi mở checkout.

| Tham số          | Định dạng                                                                                                   |
| ---------------- | ----------------------------------------------------------------------------------------------------------- |
| `vnp_TmnCode`    | Trùng `SANDBOX_TMN_CODE`                                                                                    |
| `vnp_Amount`     | Chuỗi số, bằng số nguyên VND dương nhân 100                                                                 |
| `vnp_TxnRef`     | Mã duy nhất dài 1–25 ký tự chữ, số, gạch ngang hoặc gạch dưới để dùng trực tiếp trong VietQR                |
| `vnp_OrderInfo`  | Nội dung đơn, tối đa 255 ký tự                                                                              |
| `vnp_ReturnUrl`  | URL HTTP(S) tuyệt đối, hoặc đường về app `homecare://` nằm trong danh sách cho phép                         |
| `vnp_ExpireDate` | Tùy chọn, 14 chữ số `yyyyMMddHHmmss` theo giờ Việt Nam. Có mà sai định dạng thì coi như chữ ký không hợp lệ |
| `vnp_CreateDate` | 14 chữ số theo định dạng `yyyyMMddHHmmss`                                                                   |
| `vnp_SecureHash` | HMAC-SHA512 dạng hex trên query chuẩn hóa                                                                   |

IPN và URL quay về có `vnp_TmnCode`, `vnp_TxnRef`, `vnp_Amount`, `vnp_OrderInfo`, `vnp_TransactionNo`, `vnp_ResponseCode`, `vnp_TransactionStatus`, `vnp_PayDate`, `vnp_BankCode`, `vnp_CardType` và `vnp_SecureHash`. `vnp_PayDate` dùng giờ Việt Nam. `vnp_TransactionStatus` là `00` khi thành công và `02` khi giao dịch kết thúc với lỗi hoặc hủy trong sandbox. ATM dùng `NCB` và `ATM`. QR dùng `VIETQR` và `QRCODE`.

| Mã   | Ý nghĩa                                                                                       |
| ---- | --------------------------------------------------------------------------------------------- |
| `00` | Thành công, kể cả khi ngân hàng giả lập báo đã nhận đủ tiền                                   |
| `24` | Khách hủy giao dịch                                                                           |
| `51` | Thẻ bị từ chối hoặc ngân hàng giả lập báo chuyển thiếu. IPN vẫn mang số tiền phải thu ban đầu |
| `79` | OTP sai quá số lần cho phép                                                                   |
| `11` | Hết hạn theo bảng mã VNPay dùng chung. HC-36 quản lý hết hạn payment                          |
| `97` | Chữ ký không hợp lệ. Với URL mở checkout, sandbox trả `400` và dừng trước khi gửi IPN         |

| Kịch bản                     | Giá trị form    | Hành vi                                                                               |
| ---------------------------- | --------------- | ------------------------------------------------------------------------------------- |
| Bình thường                  | `normal`        | Một thông báo IPN                                                                     |
| IPN gửi 2 lần                | `duplicate`     | Hai thông báo giống hệt query, chữ ký và số giao dịch                                 |
| IPN trễ 30 giây              | `delay`         | Chờ `SANDBOX_IPN_DELAY_MS` trước khi gọi merchant, mặc định 30 giây                   |
| IPN chữ ký sai               | `bad-signature` | Đổi một ký tự hex của chữ ký IPN. URL quay về vẫn dùng chữ ký đúng                    |
| Không gửi IPN (thử đối soát) | `none`          | Giao dịch đã chốt ở cổng, không gửi IPN, trình duyệt vẫn quay về. Dùng để demo HC-128 |

Khi mở đường dẫn thanh toán đã ký đúng, cổng xét theo thứ tự:

1. **S1.** Còn phiên trong bộ nhớ: dùng lại phiên đó, kể cả khi đã quá `vnp_ExpireDate`, vì khách đã mở trước hạn. Số tiền, nội dung hoặc `vnp_CreateDate` khác phiên cũ thì trả `400`.
2. **S2.** Mất phiên nhưng giao dịch đã chốt trên đĩa: quay về ngay với kết quả đã lưu tới đích của đường dẫn vừa mở, không gửi thêm IPN. Số tiền, nội dung hoặc `vnp_CreateDate` khác bản đã lưu thì trả `400`.
3. **S3.** Đã tới `vnp_ExpireDate` (đúng thời điểm đó cũng tính là hết hạn): trả `400` với thông báo giao dịch đã hết hạn, không tạo phiên và không gửi IPN.
4. Còn lại: mở phiên mới.

**S4.** Khi dùng lại phiên chưa chốt, đích quay về lấy theo đường dẫn đã ký mới nhất, để khách mở trên web rồi mở lại từ app vẫn quay về đúng nơi. Phiên đã chốt giữ đích cũ.

### 4.1 Truy vấn và hoàn tiền (VNPay 2.1.0)

Một đường dẫn `POST /merchant_webapi/api/transaction`, `Content-Type: application/json`, phân biệt bằng `vnp_Command`. Chữ ký là HMAC-SHA512 trên giá trị các trường nối bằng `|`, trường vắng mặt là chuỗi rỗng; thứ tự trường của từng lệnh và từng chiều nằm ở `packages/shared/src/vnpay-transaction.ts`, backend dùng chung.

- Trường chung: `vnp_RequestId` (1–32 ký tự chữ, số), `vnp_Version` `2.1.0`, `vnp_Command`, `vnp_TmnCode`, `vnp_TxnRef`, `vnp_OrderInfo`, `vnp_TransactionNo` (tùy chọn), `vnp_TransactionDate` (đúng `vnp_CreateDate` lúc mở checkout), `vnp_CreateDate`, `vnp_IpAddr`, `vnp_SecureHash`.
- `refund` thêm `vnp_TransactionType` (`02` toàn phần, `03` một phần), `vnp_Amount` (VND × 100), `vnp_CreateBy`.
- Mọi câu trả lời đều có chữ ký, gồm `vnp_ResponseId`, `vnp_Command`, `vnp_ResponseCode`, `vnp_Message`, `vnp_TmnCode`, `vnp_TxnRef` và các trường giao dịch khi có.

| `vnp_ResponseCode` | `querydr`                                                                                    | `refund`                                                        |
| ------------------ | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `00`               | Tìm thấy. `vnp_TransactionStatus`: `00` đã thu, `01` chưa chốt, `02` từ chối hoặc hủy        | Đã hoàn (`vnp_TransactionStatus` `00`)                          |
| `02`               | Sai mã merchant                                                                              | Sai mã merchant                                                 |
| `03`               | Thiếu trường hoặc sai định dạng                                                              | Thiếu trường hoặc sai định dạng                                 |
| `04`               | —                                                                                            | Hoàn toàn phần sau khi đã hoàn một phần                         |
| `91`               | Không có giao dịch khớp `vnp_TxnRef`, `vnp_TransactionDate` (và `vnp_TransactionNo` nếu gửi) | Như `querydr`                                                   |
| `93`               | —                                                                                            | Vượt hạn mức cộng dồn, hoặc loại `02` mà số tiền khác số đã thu |
| `94`               | —                                                                                            | Dùng lại `vnp_RequestId` cho số tiền hoặc loại khác             |
| `95`               | —                                                                                            | Giao dịch gốc không thành công                                  |
| `97`               | Chữ ký sai                                                                                   | Chữ ký sai                                                      |

Gửi lại `refund` đã thành công với cùng `vnp_RequestId`, loại và số tiền trả đúng câu trả lời cũ và không hoàn thêm.

## 5. Dữ liệu

Phiên nằm trong bộ nhớ một tiến trình sandbox trong 30 phút, hoặc tới khi IPN đang gửi hoàn tất. Kết quả cuối của mỗi giao dịch và các khoản đã hoàn được ghi thành một tệp trong `SANDBOX_REFUND_DIRECTORY` (mặc định `.sandbox-refunds`) trước khi gửi IPN, nên `querydr` và `refund` vẫn đúng sau khi khởi động lại; kết quả đã chốt không bị ghi đè. Giao dịch chưa chốt chỉ có trong bộ nhớ, sau khi khởi động lại `querydr` trả `91`. Mã ngẫu nhiên dùng để truy cập form. Mỗi `vnp_TxnRef` trong bộ nhớ giữ một phiên và một kết quả. Số thẻ nhập chỉ được xử lý khi nhận form. Màn OTP hiển thị bốn số cuối. Prisma của HC-36 ánh xạ `Payment.txnRef` sang `vnp_TxnRef` và `Payment.providerTxnNo` sang `vnp_TransactionNo`. HC-36 sinh mã tham chiếu riêng tối đa 25 ký tự theo trường mục đích VietQR.

### VietQR động

Các đối tượng TLV có ID và độ dài hai chữ số, tiếp theo là giá trị. Dữ liệu demo chỉ dùng ký tự ASCII.

| Tag        | Giá trị                                                            |
| ---------- | ------------------------------------------------------------------ |
| `00`       | `01`, phiên bản định dạng payload                                  |
| `01`       | `12`, mã động                                                      |
| `38/00`    | `A000000727`, định danh NAPAS                                      |
| `38/01/00` | BIN mẫu `970436`                                                   |
| `38/01/01` | Tài khoản giả `0000000000`                                         |
| `38/02`    | `QRIBFTTA`, chuyển nhanh đến tài khoản                             |
| `53`       | `704`, VND                                                         |
| `54`       | Số tiền nguyên VND                                                 |
| `58`       | `VN`                                                               |
| `62/08`    | Mục đích chuyển khoản bằng đúng `vnp_TxnRef`                       |
| `63`       | CRC16-CCITT tính trên chuỗi tới hết `6304`, giá trị 4 hex viết hoa |

Tham chiếu [đặc tả VNPay 2.1](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html), [EMVCo Merchant-Presented Mode](https://www.emvco.com/documents-search/?post_id=12643&type=specifications) và [đặc tả QR NAPAS, bảng 6](https://www.kiemtrabank.com/documents/QR_Format_T%26C_v1.5.2_EN_102022.pdf#page=11).

## 6. Quy tắc nghiệp vụ và chống bypass

- HC-36 ký URL với `signVnpParams` từ `@homecare/shared`, dùng `VNPAY_HASH_SECRET` trùng `SANDBOX_HASH_SECRET`. Helper trong `packages/shared/src/vnpay.ts` sắp xếp khóa, mã hóa UTF-8 kiểu form và bỏ hai trường hash trước khi ký. Thiết lập `SANDBOX_TMN_CODE` trùng mã merchant trong URL.
- HC-36 dùng `verifyVnpSignature`, đối chiếu merchant, `txnRef`, số tiền và trạng thái dưới khóa giao dịch theo ADR-0003. Chỉ kết quả đã xác minh (IPN, trang quay về có chữ ký, QueryDR) có quyền cập nhật payment và hoàn tất booking theo ADR-0009.
- Sandbox đọc giá và thông tin giao dịch từ URL đã xác minh. Biểu mẫu chỉ chọn thao tác và kịch bản. Việc gửi lại cùng biểu mẫu sau khi chốt dùng lại kết quả và URL đã ghi nhận.
- Đích IPN đến từ môi trường. Sandbox chờ tối đa 3 giây mỗi lần gửi. Nếu mất kết nối, nhận lỗi HTTP 5xx, `RspCode=99` hoặc phản hồi thành công HTTP chứa JSON không đọc được, sandbox thử lại một lần với cùng query. Nhật ký chỉ ghi mã trả lời và tình trạng gửi.

## 7. Event

Sandbox phát IPN HTTP theo các kịch bản của ADR-0003. HC-36 xử lý idempotency và phát `payment.succeeded` qua outbox khi cập nhật payment thành công. Chi tiết nằm trong [hợp đồng HC-36](payments.md).

## 8. Kiểm thử

- Unit có vector cố định cho HMAC-SHA512, sửa số tiền hoặc chữ ký, và đọc lại TLV VietQR với CRC.
- Tích hợp HTTP dùng merchant loopback. Các ca bao phủ giao dịch thẻ thành công, từ chối, hủy, OTP sai, VietQR đủ hoặc thiếu tiền, IPN lặp, trễ, sai chữ ký, không gửi IPN và lỗi kết nối; `querydr` và `refund` gồm khởi động lại, hạn mức cộng dồn và gửi lại cùng mã. Backend có thêm một ca gọi thật tới máy chủ này (`provider/mock-gateway.http.spec.ts`).

## 9. Câu hỏi mở

Khi tích hợp HC-36, cấu hình `SANDBOX_IPN_URL` theo đường dẫn callback thực tế của backend.
