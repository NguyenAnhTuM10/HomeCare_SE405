# Spec: Catalog — dịch vụ, tùy chọn đặt lịch, tùy chọn sửa chữa

- Module: catalog · Trạng thái: đang chạy
- Liên quan: [luong-nghiep-vu.md](luong-nghiep-vu.md) mục 3, 5.1, 5.5, 10 · [ADR-0009](../adr/0009-thanh-toan-khi-hoan-thanh-va-so-cai-ktv.md) · HC-29 (công thức báo giá), HC-31 (khung giờ trống)
- Code: `backend/src/modules/catalog`, `packages/shared/src/catalog.ts`, `backend/prisma/schema/catalog.prisma`, `backend/test/catalog.e2e-spec.ts`

## 1. Mục tiêu

App Expo lấy **toàn bộ dữ liệu giá và tùy chọn** từ server thay vì hard-code: danh sách dịch vụ, add-on, voucher đang dùng được, phí dịch vụ, giá sửa chữa, các mức khẩn. Server là nguồn sự thật cho giá; catalog chỉ **cung cấp dữ liệu**, công thức báo giá `T = G + F − D` nằm ở HC-29 và đọc catalog qua `CatalogService`.

## 2. Phạm vi

- Trong phạm vi: 4 endpoint đọc; bảng cấu hình giá; seed khớp `frontend/src/mocks/seed.json`.
- Ngoài phạm vi: công thức báo giá (HC-29), khung giờ trống (HC-31, không trả time slot ở đây), admin quản lý catalog, màn app (HC-37), hạng mục báo giá sửa của ca kiểm định (HC-102), dịch vụ `tracking-live` của mock (không phải dịch vụ bán được).

## 3. Luồng người dùng

App mở màn đặt lịch: `GET /services?domain=…` để hiện danh sách, `GET /booking-options` cho add-on + voucher + phí dịch vụ, riêng luồng sửa chữa gọi thêm `GET /repair-options`. Client chỉ gửi **id/code** khi đặt; giá do server tính lại.

## 4. API (hợp đồng)

Prefix `/api/v1`. Cần đăng nhập, mọi vai trò đều đọc được (không `@Public()`, không `@Roles()`).

| Method | Path               | Vai trò      | Request (zod schema)                                          | Response                                                     | Lỗi (`code`)                                                 |
| ------ | ------------------ | ------------ | ------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------ |
| GET    | `/services`        | đã đăng nhập | query `listServicesQuerySchema` (`domain?` enum, `.strict()`) | `ServiceView[]` (đang bán, theo `sortOrder`)                 | `VALIDATION_FAILED` (400), `UNAUTHENTICATED` (401)           |
| GET    | `/services/:id`    | đã đăng nhập | `id` UUID (`ParseUUIDPipe`)                                   | `ServiceView`                                                | `VALIDATION_FAILED` (400), `CATALOG_SERVICE_NOT_FOUND` (404) |
| GET    | `/booking-options` | đã đăng nhập | —                                                             | `{ platformFee, addOns[], vouchers[] }`                      | `UNAUTHENTICATED` (401)                                      |
| GET    | `/repair-options`  | đã đăng nhập | —                                                             | `{ warrantyRateBp, warrantyDays, urgencyLevels[], rooms[] }` | `UNAUTHENTICATED` (401)                                      |

Kiểu response nằm ở `packages/shared/src/catalog.ts`. Tiền là `Int` VND; tỷ lệ bảo hành là **basis point** (`warrantyRateBp: 800` = 8%) để không dùng số thực cho tiền.

Voucher trả về chỉ gồm `code`, `discountType`, `value`, `maxDiscount`, `minOrder`, `endsAt`; không lộ `id`, `usedCount`, `usageLimit`.

## 5. Dữ liệu

Migration `20261205110000_catalog_options` (chỉ thêm, tương thích ngược):

- `services`: thêm `subtitle`, `included_areas`, `response_label`, `demand_label`, `sort_order` (đều có default).
- `repair_urgencies` (`code`, `label`, `fee`, `eta_label`, `sort_order`, `is_active`), `repair_rooms` (`label`, `sort_order`, `is_active`).
- `catalog_settings` (khóa kiểu enum `CatalogSettingKey`): `PLATFORM_FEE` 15.000, `REPAIR_DIAGNOSTIC_FEE` 45.000 (không còn dùng từ khi giá sửa cố định), `REPAIR_WARRANTY_RATE_BP` 800, `REPAIR_WARRANTY_DAYS` 14. Thiếu khóa nào → lỗi 500 rõ ràng (chạy lại seed), không có giá trị mặc định trong code.

Seed (`pnpm db:seed`) là upsert theo `code`/`key`/`label` nên chạy nhiều lần không nhân bản; dữ liệu khớp mock (vệ sinh máy lạnh 180.000đ, add-on 20.000/45.000/30.000, voucher `HOMECARE10`, mức khẩn 0/65.000/140.000).

**Combo** là dịch vụ `CLEANING` bình thường, mã bắt đầu bằng `combo-`: máy lạnh + nhà tắm 340.000đ, bếp + nhà tắm 410.000đ, sofa + rèm thảm 590.000đ. Không có bảng riêng, nên báo giá, điều phối và mã ưu đãi chạy như mọi dịch vụ khác. Database đang chạy nhận ba combo qua migration `20261231090000_service_combos`.

## 6. Quy tắc nghiệp vụ & chống bypass

- Chỉ hiển thị dịch vụ `isActive`; `/services/:id` của dịch vụ ngừng bán trả 404 như dịch vụ không tồn tại (không lộ).
- Voucher chỉ hiện khi `startsAt <= now < endsAt` và `usedCount < usageLimit` (hoặc không giới hạn). Việc kiểm tra lại khi áp mã thuộc HC-29; danh sách này chỉ để hiển thị.
- Không phụ phí theo phương thức thanh toán; phí dịch vụ `F` cố định hiện từ lúc báo giá.
- Catalog là dữ liệu chung, không thuộc sở hữu người dùng nên không có kiểm tra IDOR.

## 7. Event

Không phát và không tiêu thụ event (module chỉ đọc).

## 8. Kiểm thử

- Unit: `catalog.policy.spec.ts` (lọc voucher theo thời gian/lượt, inject `now`), `catalog.mapper.spec.ts` (row → DTO, không lộ trường nội bộ, thiếu setting), `catalog.service.spec.ts`.
- E2E (`backend/test/catalog.e2e-spec.ts`): 401 không token; 200 dữ liệu đúng; 400 (`domain=XYZ`, `?foo=1`, id không phải UUID); 404 (không tồn tại, ngừng bán); voucher hết hạn/chưa bắt đầu/hết lượt không xuất hiện, không lộ `usedCount`/`usageLimit`.
