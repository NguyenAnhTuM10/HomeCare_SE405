# Ví trong app

- Gói: 1 (thanh toán). Module: `backend/src/modules/wallet`, màn Ví của `orders` và app.
- Trạng thái: lead duyệt ngày 27/12/2026. Hoàn tiền vào Ví và rút tiền đã làm; chưa dùng số dư để trả đơn hàng.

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

## 3. Rút tiền

Theo cách TikTok Shop cho người bán rút tiền, mở cho cả khách để tiền hoàn không bị giữ trong app.

| Luật      | TikTok Shop (người bán) | HomeCare                                                             |
| --------- | ----------------------- | -------------------------------------------------------------------- |
| Tối thiểu | 10.000đ                 | 10.000đ                                                              |
| Phí       | Miễn phí                | Miễn phí                                                             |
| Xác nhận  | Mật khẩu rút tiền 6 số  | Nhập lại mật khẩu đăng nhập; sai 5 lần thì khóa rút tiền 15 phút     |
| Hủy       | Không hủy được          | Không hủy được                                                       |
| Số lần    | 1 lần mỗi 24 giờ        | Xong yêu cầu trước mới gửi yêu cầu sau                               |
| Ai rút    | Người bán               | Khách, người bán, người giới thiệu (kể cả kỹ thuật viên có hoa hồng) |

1. **Số dư rút được** = tiền bán đã về + hoa hồng đã nhận + tiền hoàn - đã rút. Khoản đang chờ không tính. Server tính dưới khóa theo người, nên nhiều yêu cầu cùng lúc không rút quá số dư.
2. **Giữ tiền ngay:** gửi yêu cầu là trừ khỏi ví trong cùng giao dịch. Mỗi người chỉ có một yêu cầu chờ (unique index trong DB).
3. **Admin nhận xử lý trước:** chỉ admin đang nhận mới thấy số tài khoản đầy đủ và mới quyết định được, nên hai admin không chuyển khoản trùng. Mọi admin bỏ nhận được, kèm lý do và đúng giờ nhận đang thấy.
4. **Đã chuyển:** admin nhập mã giao dịch ngân hàng, mỗi mã dùng một lần. **Từ chối:** phải có lý do, tiền trở lại ví đúng một lần.
5. **Dữ liệu ngân hàng:** chủ ví và danh sách của admin chỉ thấy 4 số cuối. Số đầy đủ bị xóa ngay khi yêu cầu xong, và không bao giờ vào audit, sự kiện, thông báo hay log.
6. **Người bán nợ phí trả hàng:** đã rút hết tiền bán rồi mới phát sinh phí thì số dư chung âm, được tính là đang nợ nên chưa đăng thêm món mới.

Trạng thái: `PENDING` sang `PAID` hoặc `REJECTED`, hai trạng thái sau là cuối.

## 4. Dữ liệu

`wallet_entries` chỉ ghi thêm: `owner_id`, `kind` (`REFUND`, `WITHDRAWAL`, `WITHDRAWAL_RETURN`), `amount` (VND có dấu, DB kiểm dấu theo `kind`), `title`, `source_key` duy nhất. `wallet_withdrawals` giữ yêu cầu rút. Tiền bán hàng và hoa hồng vẫn ở sổ của module `orders`; màn Ví ghép ba nguồn. Sổ kép của đơn hàng có thêm tài khoản `WALLET`: khoản hoàn ghi nợ `REFUND_PAYABLE`, có `WALLET`.

## 5. API và sự kiện

- `GET /orders/wallet` có thêm `refunds: { available, pending }` và dòng lịch sử `kind = REFUND`. `pending` luôn là 0. App bản cũ không đọc được phản hồi mới, nên phải cập nhật app cùng lúc.
- `GET /orders/wallet` có `available` và `withdrawals` (20 yêu cầu gần nhất).
- `POST /orders/wallet/withdrawals` cần `Idempotency-Key`. Mật khẩu không vào dấu vân tay chống gửi trùng lưu trong DB.
- Admin: `GET /admin/wallet/withdrawals?status=`, `POST /admin/wallet/withdrawals/:id/{claim,release,pay,reject}`.
- `wallet.withdrawal_decided` báo chủ ví kết quả.
- `refund.succeeded` và phản hồi hoàn tiền có thêm `destination = WALLET`. `order.refunded` có thêm `destination`.
- Thông báo `payment.refunded` (dịch vụ) và `order.refunded` (đơn hàng) mở màn Ví.

## 6. Cấu hình

`REFUND_TO_WALLET` mặc định `true`. Đặt `false` để quay lại hoàn qua API của cổng và luồng thủ công HC-127.

## 7. Kiểm thử

`backend/test/refund-wallet.e2e-spec.ts`: khiếu nại hoàn một phần, gửi trùng và song song, tranh phần còn lại, khoản đã gửi cổng hoặc đã nhận tay, tiền mặt, hủy đơn với hai worker, và lỗi ghi sổ thì hủy cả lần hoàn.

`backend/test/wallet-withdrawal.e2e-spec.ts`: rút cùng lúc, gửi trùng, quá số dư, ai thấy số tài khoản, hai admin tranh nhau, mã giao dịch dùng lại, từ chối hai lần, sai mật khẩu, và người bán nợ sau khi đã rút.
