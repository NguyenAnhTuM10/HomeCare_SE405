# ADR-0003: Cổng thanh toán mô phỏng kiểu VNPay

- Trạng thái: Đã chấp nhận (cài đặt: TV3, Phase 1). Thời điểm thanh toán và việc booking hết hạn được thay bởi [ADR-0009](0009-thanh-toan-khi-hoan-thanh-va-so-cai-ktv.md); phần cổng, chữ ký và IPN giữ nguyên.
- Ngày: 2026-11-13

## Bối cảnh

Đồ án cần thanh toán "giống thật" nhưng không xử lý tiền thật, và phải demo được các kịch bản khó: thất bại, người dùng hủy, IPN đến trễ hoặc đến nhiều lần, chữ ký sai.

## Quyết định

- Dựng `payment-sandbox`: một service **tách biệt** (port 4100, secret riêng) mô phỏng giao thức VNPay 2.1:
  - API tạo URL thanh toán có `vnp_SecureHash` (HMAC-SHA512 trên query đã sắp xếp), `vnp_TxnRef` duy nhất, số tiền ×100 như VNPay.
  - Trang sandbox cho chọn: thành công / thất bại / hủy / "IPN gửi 2 lần" / "IPN trễ 30 s".
  - Sandbox gọi **IPN server-to-server** về API. IPN, trang quay về và QueryDR cùng dùng một luồng xác nhận (HC-126/HC-128).
- Trong API, interface `PaymentProvider` (`createPaymentUrl`, `verifyCallback`, `queryTransaction`, `refund`) có hai implementation: `MockVnpayProvider` và `VnpayProvider` (sandbox thật), chọn bằng biến môi trường.
- IPN xác minh chữ ký, ghi `payment_events` kể cả khi xác thực thất bại và khóa dòng liên quan. Theo [hợp đồng HC-36](../specs/payments.md), merchant kiểm tra số tiền trước khi trả `RspCode=02` cho lượt đã kết thúc. IPN thành công cập nhật payment và ghi outbox `payment.succeeded` trong cùng transaction.
- Theo ADR-0009, job BullMQ chuyển payment `PENDING` đã tới hạn 15 phút sang `EXPIRED`. Booking tiếp tục ở `WORK_DONE` để khách thanh toán lại. Xác nhận đã trừ đúng tiền vẫn có hiệu lực sau hạn nếu lịch hoặc nợ chưa được trả.

## Hệ quả

- (+) Demo được mọi nhánh lỗi; khi có merchant VNPay chỉ cần đổi provider.
- (−) Phải tự viết sandbox (khoảng 1 ngày công).

## Bổ sung 2026-12-22 (HC-125)

`VnpayProvider` (sandbox chính thức của VNPay) đã có, chọn bằng `VNPAY_PROVIDER=vnpay`; `mock-vnpay` vẫn là mặc định cho dev, CI và demo mã QR. Hai lớp kế thừa `VnpayGatewayProvider` để dùng chung dựng URL, ký và xác minh. Đổi cổng khi còn phiên chờ và giới hạn hoàn tiền tạm thời (đến HC-127) được mô tả ở [hợp đồng thanh toán, mục 14](../specs/payments.md#14-hai-cổng-thanh-toán-hc-125).

## Bổ sung 2026-12-22 (HC-126, HC-128)

Với cổng chính thức, URL quay về luôn là HTTPS của API. API xác minh chữ ký như IPN trước khi tìm giao dịch và dựng đường về app từ dữ liệu đã lưu. Cổng mock vẫn có thể quay thẳng về app. Worker dùng QueryDR khi thiếu xác nhận. Phản hồi không có chữ ký, kể cả mã 99, giữ nguyên trạng thái. Xem [quy tắc đối soát](../specs/payments.md#15-đối-soát-hc-128).
