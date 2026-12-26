# Ví trong app

- Gói: 1 (thanh toán). Module: `backend/src/modules/wallet`, màn Ví của `orders` và app.
- Trạng thái: lead duyệt ngày 27/12/2026. Phần hoàn tiền vào Ví đã làm; phần rút tiền làm ở PR sau.

## 1. Vì sao

API hoàn tiền của VNPay sandbox không trả lời ([payments.md](payments.md) mục 14), nên khoản hoàn qua cổng phải chờ admin chuyển khoản tay. Lead chọn cách của TikTok Shop: tiền hoàn vào ví trong app ngay khi được duyệt.

## 2. Luật

1. **Hoàn vào Ví:** khoản khách trả qua cổng được hoàn vào Ví của chính khách, áp dụng cho khiếu nại dịch vụ, admin hoàn trực tiếp, và đơn Chợ bị hủy hoặc trả hàng. Tiền vẫn ở HomeCare nên không gọi cổng.
2. **Tiền mặt không đổi:** đơn trả tiền mặt vẫn nhận mã ưu đãi `REFUND-`.
3. **Một khoản một đường:** khoản đã từng gửi sang cổng, hoặc admin đã nhận chuyển khoản tay, đi tiếp đường cũ dù cấu hình đã đổi. Đường trả chốt ngay lúc lập khoản hoàn (`refunds.to_wallet`, `order_refunds.to_wallet`); khoản có từ trước là `false` nên không bao giờ được trả thêm vào ví.
4. **Không hoàn hai lần:** mỗi khoản hoàn có khóa nguồn `refund:<id>` duy nhất trong `wallet_entries`. Tổng hoàn không vượt số đã trả như cũ.
5. **Cùng giao dịch:** trạng thái khoản hoàn, dòng ví, sổ cái kỹ thuật viên, audit và outbox cùng commit hoặc cùng hủy.
6. **Riêng tư:** `GET /orders/wallet` chỉ trả tiền của người gọi.

Phần thu lại từ thu nhập của kỹ thuật viên và báo cáo doanh thu không đổi: chúng tính theo khoản hoàn, không theo đích đến của tiền.

## 3. Dữ liệu

`wallet_entries` chỉ ghi thêm: `owner_id`, `kind` (`REFUND`), `amount` (VND, dương), `title`, `source_key` duy nhất. Tiền bán hàng và hoa hồng vẫn ở sổ của module `orders`; màn Ví ghép ba nguồn. Sổ kép của đơn hàng có thêm tài khoản `WALLET`: khoản hoàn ghi nợ `REFUND_PAYABLE`, có `WALLET`.

## 4. API và sự kiện

- `GET /orders/wallet` có thêm `refunds: { available, pending }` và dòng lịch sử `kind = REFUND`. `pending` luôn là 0. App bản cũ không đọc được phản hồi mới, nên phải cập nhật app cùng lúc.
- `refund.succeeded` và phản hồi hoàn tiền có thêm `destination = WALLET`. `order.refunded` có thêm `destination`.
- Thông báo `payment.refunded` (dịch vụ) và `order.refunded` (đơn hàng) mở màn Ví.

## 5. Cấu hình

`REFUND_TO_WALLET` mặc định `true`. Đặt `false` để quay lại hoàn qua API của cổng và luồng thủ công HC-127.

## 6. Kiểm thử

`backend/test/refund-wallet.e2e-spec.ts`: khiếu nại hoàn một phần, gửi trùng và song song, tranh phần còn lại, khoản đã gửi cổng hoặc đã nhận tay, tiền mặt, hủy đơn với hai worker, và lỗi ghi sổ thì hủy cả lần hoàn.
