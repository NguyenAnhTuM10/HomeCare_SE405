# Spec: Admin › Đối soát giao dịch, IPN, hoàn tiền, sổ cái (HC-61)

- Module: payments · Gói Lead · Vùng code: `backend/src/modules/payments`, `packages/shared`, `frontend/src/pages/admin`
- Liên quan: `docs/specs/luong-nghiep-vu.md` mục 7 (Admin, PAY-8), `docs/specs/payments.md` mục 12–13, HC-36, HC-62, HC-77, HC-130
- Trạng thái: Đã triển khai

## 1. Mục tiêu

Admin đối soát được toàn bộ dòng tiền trên một màn hình: giao dịch, IPN (kể cả IPN sai chữ ký), hoàn tiền, sổ cái KTV và đợt chi trả tuần. Không có thao tác sửa số tiền trực tiếp; mọi điều chỉnh đi qua bản ghi hoàn tiền hoặc bút toán sổ cái có lý do và audit.

## 2. API (chỉ `ADMIN`)

Mọi route yêu cầu JWT vai trò `ADMIN`; thiếu token trả `401 UNAUTHENTICATED`, vai trò khác trả `403 FORBIDDEN`. Query dùng schema `.strict()` nên tham số lạ trả `400 VALIDATION_FAILED`.

| Method | Path                                    | Query                                                                | Kết quả                                                   |
| ------ | --------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------- |
| GET    | `/api/v1/payments/admin/payments`       | `status?`, `method?`, `page`, `pageSize`                             | Phân trang giao dịch, mới nhất trước                      |
| GET    | `/api/v1/payments/admin/payment-events` | `paymentId?`, `signatureValid?` (`true`/`false`), `page`, `pageSize` | Nhật ký IPN, gồm cả bản ghi sai chữ ký chưa gắn giao dịch |
| GET    | `/api/v1/payments/admin/refunds`        | `status?`, `paymentId?`, `page`, `pageSize`                          | Phân trang khoản hoàn kèm lý do                           |
| GET    | `/api/v1/payments/admin/ledger`         | `technicianId?`, `status?`, `kind?`, `page`, `pageSize`              | Bút toán sổ cái KTV kèm tên/mã KTV, gồm `PENDING`/`HELD`  |
| GET    | `/api/v1/payments/admin/payouts`        |                                                                      | Đợt chi trả tuần hiện tại kèm tên/mã KTV                  |

- `page` mặc định 1, `pageSize` mặc định 20, tối đa 100. Phản hồi có dạng `{ items, page, pageSize, total }` (trừ payouts).
- Tiền là số nguyên VND; thời gian là ISO 8601 UTC. Tên KTV lấy qua `UserDirectoryService`, không trả email/SĐT.
- Đợt chi trả tuần bắt đầu thứ Hai theo giờ Việt Nam. Chỉ số dư `AVAILABLE` dương mới vào danh sách `eligible`; bút toán `PENDING` hoặc `HELD` không bao giờ được chi. Đánh dấu đã chuyển dùng `POST /api/v1/payments/payouts/:technicianId/transferred` hiện có (ghi bút toán `PAYOUT` âm, audit và Outbox `ledger.payout_transferred` trong cùng transaction).
- Hoàn tiền dùng `POST /api/v1/payments/refunds` hiện có: bắt buộc `reason`, `Idempotency-Key`, ghi audit `refund.requested`/`refund.succeeded` và Outbox. Không có endpoint nào cho phép sửa `amount`/`status` của giao dịch, hoàn tiền hay bút toán đã ghi.

## 3. Màn hình admin

`/admin/payments` (`AdminPaymentsPage`) có 5 thẻ: Giao dịch, IPN, Hoàn tiền, Sổ cái KTV, Chi trả tuần.

- Giao dịch: lọc trạng thái/phương thức; nút Hoàn tiền mở hộp thoại hiện phần đã hoàn, nhập số tiền và lý do (gửi `POST /payments/refunds`). `Idempotency-Key` lưu trên máy theo admin và giao dịch cho tới khi có kết quả rõ ràng: đóng mở lại hộp thoại hoặc tải lại trang vẫn gửi đúng lần hoàn cũ, không tạo khoản thứ hai.
- IPN: lọc chữ ký hợp lệ / sai chữ ký; cột Nguồn phân biệt IPN từ cổng với trang trả về; hiển thị payload thô đã nhận.
- Hoàn tiền: phía trên danh sách hiện các khoản cổng chưa xác nhận để nhận xử lý, xác nhận đã chuyển khoản hoặc bỏ nhận theo luật HC-127 (`docs/specs/payments.md`).
- Chi trả tuần: liệt kê KTV đủ điều kiện kèm số tiền và nút "Đánh dấu đã chuyển"; danh sách đã chuyển trong tuần.
- Không có ô nhập/sửa số tiền trực tiếp trên bất kỳ bản ghi nào.

## 4. Kiểm thử

- Unit: `mapper/admin-reconcile.mapper.spec.ts` kiểm ánh xạ giao dịch, IPN sai chữ ký, hoàn tiền và bút toán sổ cái.
- E2E: `backend/test/admin-reconciliation.e2e-spec.ts` kiểm 401/403, query lạ 400, lọc giao dịch/IPN/hoàn tiền/sổ cái, IPN sai chữ ký vẫn hiện, KTV chỉ có `PENDING`/`HELD` không vào đợt chi trả, đánh dấu đã chuyển ghi audit + Outbox và chỉ chi số dư `AVAILABLE`.
