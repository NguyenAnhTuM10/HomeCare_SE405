# Spec: Profile — hồ sơ, địa chỉ có toạ độ và phương thức thanh toán

- Module: profile · Người phụ trách: TV1 · Trạng thái: **Đã xong API** (HC-21, 2026-12-10)
- Liên quan: HC-33 (port `OwnedAddressPort`), HC-32 (màn hồ sơ/địa chỉ trên app), [HC-23 thiết bị & nhắc bảo trì](devices.md)
- Code: `backend/src/modules/profile`, `backend/src/modules/identity/account.service.ts`,
  `packages/shared/src/profile.ts`, `backend/prisma/schema/profile.prisma`,
  `docs/specs/booking.md` (mục 5.1 địa chỉ)

## 1. Mục tiêu

Màn hồ sơ trên web đang đọc mock nên **tài khoản mới cũng thấy thẻ Visa/MoMo của người mẫu**, và booking chưa có
nguồn địa chỉ thật (`OwnedAddressPort` tạm trả 503). HC-21 thay hai chỗ đó bằng API thật:

- Mỗi người chỉ đọc/sửa được hồ sơ, địa chỉ và phương thức thanh toán **của chính mình**.
- Địa chỉ có `lat/lng` để điều phối, tính khoảng cách và chốt snapshot khi đặt lịch.
- Dữ liệu trả về giữ đúng dạng mock (`name`, `phone`, `email`, `address`, `updatedAt`,
  mảng `paymentMethods`, `profileOptions.notificationOptions`) để màn web cũ không phải đổi.

Thành công đo được: e2e có ca hai khách không thấy địa chỉ/phương thức của nhau, sửa/xoá địa chỉ người khác trả
404, KTV gọi API địa chỉ trả 403; booking tạo được bằng địa chỉ thật của khách.

## 2. Phạm vi

|                   |                                                                                                                                                                                                          |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Trong phạm vi** | `GET/PUT /profile`, `GET /profile-options`, `GET /payment-methods`, CRUD `/addresses`, port địa chỉ cho booking                                                                                          |
| **Ngoài phạm vi** | Màn hồ sơ/địa chỉ trên app (HC-32), lưu tùy chọn thông báo (HC-44/notifications), upload ảnh đại diện, đổi email/SĐT có xác minh. Thiết bị & nhắc bảo trì đã tách sang [spec riêng](devices.md) (HC-23). |

## 3. Luồng người dùng

1. Khách mở hồ sơ → `GET /profile` (thông tin tài khoản + địa chỉ mặc định dạng chuỗi) song song
   `GET /addresses`, `GET /payment-methods`, `GET /profile-options`.
2. Sửa họ tên/SĐT → `PUT /profile`; server kiểm tra trùng số điện thoại rồi cập nhật, audit và phát outbox.
3. Thêm địa chỉ → `POST /addresses` kèm toạ độ. Địa chỉ đầu tiên tự thành mặc định.
4. Đổi mặc định → `PUT /addresses/:id/default`; xoá → `DELETE /addresses/:id`
   (nếu xoá địa chỉ mặc định, địa chỉ còn lại lâu nhất được chọn thay).
5. Đặt lịch → booking gọi `ProfileService.getOwnedAddress(userId, addressId)`: chỉ thấy địa chỉ của mình,
   không thấy thì 404 để không dò id.

## 4. API (hợp đồng)

| Method | Path                                   | Vai trò      | Request (zod schema)  | Response                 | Lỗi (`code`)                                                          |
| ------ | -------------------------------------- | ------------ | --------------------- | ------------------------ | --------------------------------------------------------------------- |
| GET    | `/api/v1/profile`                      | đã đăng nhập | –                     | `ProfileView`            | `UNAUTHENTICATED`                                                     |
| PUT    | `/api/v1/profile`                      | đã đăng nhập | `profileUpdateSchema` | `ProfileView`            | `VALIDATION_FAILED`, `PROFILE_EMAIL_IMMUTABLE`, `PROFILE_PHONE_TAKEN` |
| GET    | `/api/v1/profile-options`              | đã đăng nhập | –                     | `ProfileOptionsResponse` | `UNAUTHENTICATED`                                                     |
| GET    | `/api/v1/payment-methods`              | CUSTOMER     | –                     | `PaymentMethodView[]`    | `FORBIDDEN`                                                           |
| GET    | `/api/v1/addresses`                    | CUSTOMER     | –                     | `AddressView[]`          | `FORBIDDEN`                                                           |
| POST   | `/api/v1/addresses`                    | CUSTOMER     | `addressInputSchema`  | `AddressView` 201        | `VALIDATION_FAILED`                                                   |
| PUT    | `/api/v1/addresses/:addressId`         | CUSTOMER     | `addressInputSchema`  | `AddressView`            | `NOT_FOUND` (IDOR), `VALIDATION_FAILED`                               |
| PUT    | `/api/v1/addresses/:addressId/default` | CUSTOMER     | –                     | `AddressView`            | `NOT_FOUND` (IDOR)                                                    |
| DELETE | `/api/v1/addresses/:addressId`         | CUSTOMER     | –                     | 204                      | `NOT_FOUND` (IDOR)                                                    |

- `addressInputSchema`: `label`, `line1`, `ward?`, `district`, `city`, `lat` (−90..90), `lng` (−180..180),
  `.strict()`; toạ độ được làm tròn 5 chữ số thập phân trước khi lưu.
- `profileUpdateSchema`: `name`, `phone?` (`^(0|\+84)\d{9}$`), `email?`. Email chỉ được gửi lại **trùng** email
  hiện tại, khác thì 409 — đổi email phải qua luồng xác minh của identity.
- Client không gửi được `userId`, `fee`, `isDefault`: server tự quyết theo chủ sở hữu và danh mục.
- `GET /payment-methods` trả danh mục cố định của server nhưng dựng `accountLabel`/`detail` theo **chính người
  gọi**, thay cho việc seed sẵn thẻ của tài khoản mẫu.
- `GET /profile-options` chỉ trả nhãn hiển thị; giá trị bật/tắt vẫn do notifications lưu
  (`/notifications/preferences`, xem `docs/specs/notifications.md` câu hỏi mở #3).

## 5. Dữ liệu

Không thêm bảng/cột: `backend/prisma/schema/profile.prisma` đã có `addresses` (`label`, `line1`, `ward`,
`district`, `city`, `lat`, `lng`, index `user_id`) và `customer_profiles.default_address_id`.
`users` (tên, SĐT) do identity sở hữu — profile chỉ đọc/ghi qua `IdentityAccountService`, không tự truy vấn.

## 6. Quy tắc nghiệp vụ & chống bypass

- **Sở hữu (IDOR):** mọi câu đọc/ghi địa chỉ đều kèm `userId` của token; id người khác trả 404, không trả 403
  (không xác nhận id tồn tại). Test e2e có ca hai khách.
- **Vai trò:** địa chỉ và phương thức thanh toán dành cho `CUSTOMER`; KTV/admin nhận 403. Hồ sơ cá nhân thì
  vai trò nào cũng xem/sửa được của mình.
- **Server là nguồn sự thật:** `fee`, tên phương thức và danh sách phương thức do server định nghĩa; client chỉ
  nhận lại. `isDefault` do `customer_profiles` quyết, không nhận từ body.
- **Toạ độ:** bắt buộc và kiểm biên; booking chốt snapshot (`addressSnapshot`, `lat`, `lng`) để sửa địa chỉ về
  sau không đổi lịch sử.
- **Transaction:** mỗi thay đổi ghi (hồ sơ, tạo/sửa/xoá/đặt mặc định địa chỉ) chạy trong `prisma.$transaction`
  cùng audit và outbox; lỗi ở bất kỳ bước nào huỷ cả ba.
- **Email:** không đổi qua `/profile` (`PROFILE_EMAIL_IMMUTABLE`) vì email là định danh đăng nhập.

## 7. Event

| Outbox type                       | Aggregate | Payload                                       | Ai nghe                                |
| --------------------------------- | --------- | --------------------------------------------- | -------------------------------------- |
| `identity.profile_updated`        | `user`    | `{ userId, fullName, phone }`                 | (dự phòng cho thông báo/đồng bộ hồ sơ) |
| `profile.address_created`         | `address` | `{ userId, addressId }`                       | (dự phòng cho tracking/dispatch)       |
| `profile.address_updated`         | `address` | `{ userId, addressId }`                       |                                        |
| `profile.address_deleted`         | `address` | `{ userId, addressId, nextDefaultAddressId }` |                                        |
| `profile.default_address_changed` | `address` | `{ userId, addressId }`                       |                                        |

Audit action tương ứng: `profile.updated`, `profile.address_created`, `profile.address_updated`,
`profile.address_deleted`, `profile.default_address_changed`.

## 8. Kiểm thử

- **Unit:** `mapper/profile.mapper.spec.ts` (ghép chuỗi địa chỉ, cờ mặc định, làm tròn toạ độ),
  `domain/payment-method.catalog.spec.ts` (không lộ tên/dữ liệu tài khoản mẫu, phí ví do server quyết).
- **E2E** (`backend/test/profile.e2e-spec.ts`): 401 ẩn danh; hồ sơ riêng của từng người; cập nhật tên/SĐT kèm
  audit + outbox; 409 khi đổi email và khi trùng SĐT; 400 khi có trường lạ hoặc toạ độ ngoài biên; địa chỉ đầu
  tiên thành mặc định và hiện trong `address`; danh sách/sửa/đổi mặc định/xoá địa chỉ của người khác trả 404;
  xoá địa chỉ mặc định thì chọn địa chỉ còn lại; 403 cho KTV; hai khách nhận `paymentMethods` khác nhau;
  `profile-options` đúng nhãn mock.
- **Booking:** `backend/test/booking.e2e-spec.ts` kiểm port thật trả 404 với địa chỉ không thuộc khách.

## 9. Câu hỏi mở

1. Khi có xác minh email/SĐT, `PUT /profile` có nhận đổi email qua OTP không? (hiện 409)
2. Có cần lưu `note`/`phone người nhận` cho từng địa chỉ không? (mock chưa có, schema chưa có)
3. Xoá địa chỉ đang được booking `PENDING_DISPATCH` dùng: hiện cho phép vì booking đã có snapshot — có cần chặn?

## HC-32 Hồ sơ khách trên app

- Thông tin cá nhân dùng `GET /profile` và `PUT /profile`. Khách sửa họ tên hoặc số điện thoại, email chỉ đọc. App gửi số điện thoại khi thay đổi và luôn gửi họ tên theo hợp đồng. Với `PROFILE_PHONE_TAKEN`, câu lỗi của máy chủ hiện cạnh ô số điện thoại. Lỗi kết nối giữ nội dung đang nhập để khách thử lưu lại.
- Sổ địa chỉ tải danh sách qua `GET /addresses`. Khách thêm hoặc sửa bằng biểu mẫu địa chỉ dùng chung với Đặt lịch, chọn đặt mặc định hoặc xác nhận trước khi xóa. Sau mỗi thao tác thành công, app tải lại danh sách để lấy địa chỉ mặc định từ máy chủ.
- Biểu mẫu địa chỉ dùng ghim trên bản đồ theo hợp đồng đợt 2. Tab Tài khoản gọi lại `GET /profile` khi quay về để cập nhật tên và địa chỉ mặc định.
- Nghiệm thu gồm đổi họ tên và số điện thoại, lỗi số trùng, giữ bản nhập khi lỗi mạng, thêm/sửa/xóa/đặt mặc định, quay lại trên Android và mở các mục Hồ sơ sẵn có.
