# Spec: Báo giá phía server (một công thức cho mọi kênh)

- Module: catalog · Người phụ trách: TV2 (gói A) · Trạng thái: Nháp (HC-29)
- Liên quan: [luong-nghiep-vu.md](luong-nghiep-vu.md) mục 3 và 5.1 bước 2 · [catalog.md](catalog.md) · HC-33 (tạo booking, dùng lại `CatalogService.quote`), HC-37 (màn app)
- Code: `backend/src/modules/catalog/domain/quote.calculator.ts`, `backend/src/modules/catalog/service/catalog.service.ts` (`quote`), `packages/shared/src/catalog.ts`, `backend/test/quote.e2e-spec.ts`

## 1. Mục tiêu

Một nơi duy nhất tính giá: `T = G + F − D`. App chỉ gửi **id và mã voucher**, server tính lại mọi số tiền. Booking (HC-33) gọi lại đúng hàm này nên giá khách thấy lúc báo giá và giá lúc đặt không thể lệch nhau. Thành công khi: cùng input luôn ra cùng số, client không có cách nào tự đặt giá, voucher sai bị báo lỗi rõ thay vì bị bỏ qua (lỗi cũ của prototype).

## 2. Phạm vi

- Trong phạm vi: `POST /quotes` (tính, không ghi DB); công thức G theo nhóm dịch vụ; tính D từ voucher; bảng kê dòng giá.
- Ngoài phạm vi: giữ lượt voucher / tăng `usedCount` và giới hạn voucher theo người dùng (thuộc tạo booking HC-33); thu nhập KTV `E` (HC-57); tạo booking; mọi thay đổi schema Prisma và seed.

## 3. Luồng người dùng

Khách chọn dịch vụ (và add-on hoặc mức khẩn, mã voucher) trên app -> app gọi `POST /quotes` -> hiển thị bảng kê `lines` và tổng `total`. Với sửa chữa, `total` chỉ gồm phí kiểm tra + phí dịch vụ; giá cuối do thợ báo tại nhà và khách duyệt trên app (spec 5.1 bước 2), app hiển thị `note`.

## 4. API (hợp đồng)

| Method | Path      | Vai trò      | Request (zod schema)                                                                                                                      | Response                                                                                                                          | Lỗi (`code`)                                                                                                                                                       |
| ------ | --------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| POST   | `/quotes` | đã đăng nhập | `quoteRequestSchema` (`.strict()`): `serviceId` uuid, `addOnIds?` uuid[] (mặc định `[]`), `urgencyId?` uuid, `voucherCode?` (trim, 1..50) | 200 `QuoteResponse`: `serviceId, domain, serviceAmount (G), platformFee (F), discount (D), total (T), voucherCode, lines[], note` | `VALIDATION_FAILED` 400, `UNAUTHENTICATED` 401, `CATALOG_SERVICE_NOT_FOUND` 404, `QUOTE_OPTION_INVALID` 400, `VOUCHER_INVALID` 400, `QUOTE_DOMAIN_UNSUPPORTED` 400 |

Trả 200 (không phải 201) vì không tạo tài nguyên. Không cần `Idempotency-Key`: không tạo tiền, không ghi DB. `lines[].kind`: `SERVICE | ADD_ON | DIAGNOSTIC_FEE | PLATFORM_FEE | DISCOUNT`; dòng `DISCOUNT` có `amount` âm, còn `discount` ở cấp trên là số dương. Tiền là `Int` VND.

## 5. Dữ liệu

Không đổi schema. Chỉ đọc: `services`, `add_ons`, `repair_urgencies`, `vouchers`, `catalog_settings` (qua `CatalogRepository`).

## 6. Quy tắc nghiệp vụ & chống bypass

- `T = G + F − D`. Không phụ phí theo phương thức thanh toán, không phí cổng. `F` = `PLATFORM_FEE`.
- Vệ sinh (`CLEANING`): `G = basePrice + tổng giá add-on đã chọn`. Gửi `urgencyId` -> `QUOTE_OPTION_INVALID`.
- Sửa chữa (`REPAIR`): `G` = `REPAIR_DIAGNOSTIC_FEE`, **không** cộng `basePrice`, **không** cộng phí mức khẩn. Bắt buộc `urgencyId` hợp lệ và đang áp dụng; có `addOnIds` -> `QUOTE_OPTION_INVALID`.
- Add-on không tồn tại, đã tắt hoặc trùng id -> `QUOTE_OPTION_INVALID`.
- `APPLIANCE`: spec chưa định nghĩa giá -> `QUOTE_DOMAIN_UNSUPPORTED` (không tự bịa công thức).
- Voucher: dùng `isVoucherRedeemable` (cửa sổ `startsAt <= now < endsAt`, còn lượt) và `G >= minOrder`; ngược lại, hoặc mã không tồn tại -> `VOUCHER_INVALID` kèm lý do tiếng Việt, không bỏ qua. `PERCENT`: `D = floor(G × value / 100)` (`value` là phần trăm nguyên), chặn bởi `maxDiscount` nếu có. `FIXED`: `D = value`. Luôn `0 <= D <= G`.
- Chống bypass: schema `.strict()` nên client không gửi được `total`/`price`/`discount` (400); mọi số tiền lấy từ DB.
- Dịch vụ không có hoặc đã tắt -> 404 `CATALOG_SERVICE_NOT_FOUND`.

## 7. Event

Không phát và không tiêu thụ event.

## 8. Kiểm thử

- Unit: `quote.calculator.spec.ts` (công thức, voucher PERCENT/FIXED/trần/floor/không âm, các lỗi), `catalog.service.spec.ts` (điều phối, 404, đổi lỗi domain sang 400).
- E2E (`backend/test/quote.e2e-spec.ts`): 401 không token; 400 khi gửi `total`/`price`; 200 vệ sinh + add-on + voucher FIXED đúng số; 400 `VOUCHER_INVALID` voucher hết hạn; 404 dịch vụ tắt; 200 sửa chữa; 400 sửa chữa thiếu mức khẩn.

## 9. Câu hỏi mở

1. **Phí mức khẩn của sửa chữa tính vào đâu?** Spec 5.1 bước 2 chỉ nói báo giá = phí kiểm tra; `RepairUrgency.fee` (0 / 65.000 / 140.000) hiện chưa được cộng vào `T`. Cần chốt: cộng vào giá thợ báo sau khi kiểm tra, hay một dòng riêng khi đặt lịch.
2. **Giá `APPLIANCE`:** spec chưa có công thức nên đang từ chối `QUOTE_DOMAIN_UNSUPPORTED`. Cần chốt khi bật nhóm này.
3. **Mã voucher có phân biệt hoa/thường không?** Hiện chỉ `trim` rồi so khớp đúng như lưu trong DB (`code` unique, PostgreSQL phân biệt hoa/thường), nên `homecare10` khác `HOMECARE10`. Cần chốt có chuẩn hóa (ví dụ viết hoa) khi lưu và khi tìm không.
