# Spec: App Expo — khung, đăng nhập, hai vai trò

- Module: app mobile (`mobile/`) · Người phụ trách: Lead (TV1) · Trạng thái: **Đã xong** (2026-12-02)
- Liên quan: [ADR-0004](../adr/0004-auth-tokens.md) (token), HC-15, HC-27 (giao diện ≥90% prototype)
- Code: `mobile/src/{app,auth,lib,features}`, `packages/shared/src/auth.ts`, `.github/workflows/ci.yml`

## 1. Mục tiêu

Khách hàng và kỹ thuật viên dùng **một app** thay cho các màn web đã đóng băng. Ngay sau ticket này
mỗi người có sẵn chỗ để làm màn của mình mà không sửa file dùng chung:

- Đăng nhập thật bằng email khách hàng **hoặc** mã kỹ thuật viên (`TECH-088`), đúng ADR-0004.
- Vào app là biết mình thuộc vai trò nào và mở đúng bộ tab; không thấy tab của vai trò kia.
- Đóng app mở lại vẫn còn phiên (refresh token trong SecureStore), token bị thu hồi thì về màn đăng nhập.
- CI chạy lint + typecheck cho `mobile/` để màn mới không làm gãy khung.

## 2. Phạm vi

|                   |                                                                                                                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Trong phạm vi** | Expo Router + NativeWind (đã có); API client; đăng nhập + lưu phiên SecureStore; chặn ADMIN trên app; tab khách (5 tab) và tab thợ (5 tab); một thư mục rỗng cho mỗi màn; CI mobile |
| **Chưa làm**      | Nội dung thật của từng màn, push (HC-93), socket (HC-87); đăng ký (HC-88), quên/đổi mật khẩu (HC-89), vân tay/Face ID (HC-46) đã xong                                               |
| **Sau này**       | Điều hướng sâu (deep link theo booking), offline, EAS Update                                                                                                                        |

## 3. Luồng người dùng

1. Mở app → `AuthProvider` đọc refresh token trong SecureStore, `POST /auth/refresh` (header
   `x-client-type: mobile`) để lấy access token. Chưa có token → màn **Đăng nhập**.
2. Nhập email hoặc mã KTV + mật khẩu → `POST /auth/login`. Server trả access token (RAM) và refresh
   token (SecureStore, khoá `homecare.refresh_token`).
3. Theo `role`, router mở `/customer/home` hoặc `/technician/dashboard`; nhóm route còn lại bị
   `Stack.Protected` gỡ khỏi cây điều hướng, layout `(app)` chặn thêm nếu URL sai vai trò.
4. Mọi request sau đó đi qua `api()`; gặp 401 thì refresh **một lần** rồi gửi lại. Refresh thất bại
   (bị thu hồi, tài khoản bị khóa) → xoá phiên, về màn đăng nhập.
5. Đăng xuất ở tab Tài khoản (thợ: tab Hồ sơ): `POST /auth/logout` (best effort) rồi xoá SecureStore.

### Hồ sơ khách (HC-32)

- Tab Tài khoản hiển thị họ tên, email và số điện thoại. Nhóm Tài khoản mở Thông tin cá nhân, Sổ địa chỉ và tab Thanh toán. Địa chỉ mặc định được tóm tắt ngay tại tab Hồ sơ nếu có.
- Nhóm Tiện ích mở Vật dụng đã đăng ký và tab Lịch của tôi. Nhóm Cài đặt và hỗ trợ gồm tùy chọn thông báo, đổi mật khẩu, hotline, chat hỗ trợ và khiếu nại. Nút Đăng xuất ở cuối màn.
- Thông tin cá nhân và Sổ địa chỉ không có nút riêng trên thanh tab. Nút quay lại trên màn và Back của Android đưa khách về Hồ sơ, hoặc về danh sách nếu đang thêm/sửa địa chỉ. Xem [luồng cập nhật hồ sơ và địa chỉ](profile.md#hc-32-hồ-sơ-khách-trên-app).

```mermaid
sequenceDiagram
  participant A as App
  participant S as SecureStore
  participant API as API (x-client-type: mobile)
  A->>S: getItem(refresh token)
  alt có token
    A->>API: POST /auth/refresh {refreshToken}
    API-->>A: accessToken + refreshToken mới
    A->>S: ghi refresh token mới
  else chưa có
    A-->>A: màn Đăng nhập
  end
  A->>API: POST /auth/login {identifier, password}
  API-->>A: { accessToken, refreshToken, user.role }
  A->>S: ghi refresh token
  A-->>A: tab theo vai trò
```

## 4. API (hợp đồng)

Dùng lại module identity, không thêm endpoint. `loginSchema` / `refreshSchema` là zod `.strict()`
trong `packages/shared`; lỗi trả `{ code, message }` qua `AppException` phía server.

| Method | Path          | Dùng ở app                       |
| ------ | ------------- | -------------------------------- |
| POST   | /auth/login   | `identifier` = email hoặc mã KTV |
| POST   | /auth/refresh | khôi phục phiên, xoay vòng token |
| POST   | /auth/logout  | tab Tài khoản → Đăng xuất        |

Màn đăng nhập hiển thị `details[0].message` (lỗi theo trường) hoặc `message` tiếng Việt từ API; không
tự đoán lỗi. `ADMIN` đăng nhập trên app bị từ chối (`403`, câu "Tài khoản quản trị chỉ dùng trên trang
quản trị web") và phiên vừa tạo bị thu hồi ngay.

## 5. Dữ liệu

- Không đổi Prisma. Refresh token nằm trong **SecureStore** (keychain/keystore), không AsyncStorage.
- Access token chỉ trong RAM của tiến trình app.
- Ô "Ghi nhớ đăng nhập" (giữ từ prototype): bỏ chọn thì refresh token chỉ nằm trong RAM, đóng app là hết phiên.

## 6. Quy tắc & chống bypass

- Không log token/mật khẩu; không gửi giá tiền hay trạng thái từ app (server quyết định).
- Refresh **single-flight** trong app: hai request 401 đồng thời không dùng lại cùng refresh token
  (server coi là bị đánh cắp và cắt phiên).
- Chặn vai trò phía app chỉ là UX; mọi route API vẫn kiểm tra `@Roles` + chủ sở hữu.
- Base URL: `EXPO_PUBLIC_API_URL`, nếu không có thì IP LAN của Expo + cổng 4000. Dev không dùng
  `localhost` trên máy thật.

## 7. Event

Không phát/sự kiện mới. Đăng nhập/đăng xuất vẫn ghi audit phía server như [identity.md](identity.md).

## 8. Kiểm thử

- **CI:** job `Mobile · Lint · Typecheck` — `pnpm --filter @homecare/mobile lint` và `typecheck`.
- **Máy thật (nghiệm thu):** đăng nhập email khách hàng và `TECH-088`; mở đúng tab; tắt app mở lại
  vẫn còn phiên; đăng xuất về màn đăng nhập; sai mật khẩu 5 lần thấy đúng câu `RATE_LIMITED`.
- **Chưa có:** unit test React Native (chưa cấu hình jest/Testing Library trong `mobile/`) — ghi nhận
  ở mục 9.

## 9. Câu hỏi mở

- [ ] Thêm jest + @testing-library/react-native cho `homeRouteFor`, `resolveApiBaseUrl`, guard vai trò.
- [ ] Link EAS project (`eas init`) và `projectId` trong `app.json` trước lần build Android đầu tiên.
- [ ] Ảnh so sánh màn đăng nhập app với prototype trong PR (điện thoại thật).
