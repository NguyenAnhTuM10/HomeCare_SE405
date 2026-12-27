# Spec: Khung app, đăng nhập và phiên

- App: `mobile/src/{app,auth,lib,ui}`, màn đăng nhập ở `mobile/src/features/auth` · Trạng thái: đang chạy
- Liên quan: [ADR-0004](../adr/0004-auth-tokens.md), [identity.md](identity.md). Cách chạy và build: [mobile/README.md](../../mobile/README.md)

## 1. Đăng nhập và phiên

```mermaid
sequenceDiagram
  participant A as App
  participant S as SecureStore
  participant API
  A->>S: đọc refresh token
  alt có token
    A->>API: POST /auth/refresh
    API-->>A: access token và refresh token mới
    A->>S: ghi token mới
  else chưa có
    A-->>A: màn Đăng nhập
  end
  A->>API: POST /auth/login {identifier, password}
  API-->>A: token và vai trò
  A-->>A: mở khu vực của khách hoặc của thợ
```

- Đăng nhập bằng email, hoặc mã thợ `TECH-xxx`. Tài khoản quản trị bị từ chối trên app và phiên vừa tạo bị thu hồi ngay.
- Access token chỉ nằm trong RAM, sống 15 phút. Refresh token nằm trong SecureStore; bỏ chọn "Ghi nhớ đăng nhập" thì chỉ nằm trong RAM.
- Gặp `401` thì gia hạn **một lần** rồi gửi lại. Nhiều yêu cầu cùng lúc dùng chung một lần gia hạn, vì dùng lại token cũ bị server coi là đánh cắp.
- Chặn vai trò trong app chỉ để dễ dùng; API kiểm lại mọi yêu cầu.

## 2. Vân tay, Face ID

Bật tắt trong Tài khoản hoặc Hồ sơ. Cần máy có cảm biến đã đăng ký, đang ghi nhớ đăng nhập, và xác thực thành công một lần. Mở app thì hỏi vân tay trước khi gia hạn phiên. Hủy thì về màn đăng nhập; token vẫn được giữ.

Máy có vân tay hoặc Face ID thì màn đăng nhập **luôn có nút** này, phòng khi hộp hỏi tự bật không hiện. Vân tay chỉ mở phiên đã lưu, không thay mật khẩu: chưa bật hoặc đã đăng xuất thì app nhắc nhập mật khẩu một lần rồi bật cho lần sau. Không chạy trong Expo Go trên iPhone.

## 3. Mật khẩu

- **Quên:** nhập email, luôn hiện "Kiểm tra email của bạn" dù email có tồn tại hay không.
- **Đặt lại:** mở từ liên kết `homecare://reset-password?token=…`, dùng một lần, sống 30 phút. Xong thì mọi phiên bị thu hồi.
- **Đổi:** trong Tài khoản hoặc Hồ sơ. Máy đang dùng vẫn đăng nhập, máy khác bị đăng xuất.

Luật phía server: [identity-password-reset.md](identity-password-reset.md). Web chưa có trang đặt lại mật khẩu, nên liên kết chỉ mở được trên máy đã cài app.

## 4. Điều hướng

- Màn tab nằm trong `customer/(tabs)/`; màn con xếp chồng lên trên, nhờ vậy Quay lại luôn về màn vừa rời.
- Đi tới một tab dùng `openTab`, nút Quay lại dùng `useGoBack` hoặc `goBackOr` (`src/lib/navigation.ts`).
- Màn con để xem thì vẽ thêm thanh dưới. Danh sách ở `src/features/customer/tabs.ts`.

## 5. Giao diện

- Màn mới dùng bộ `@/ui`. Màn đặt lịch cũ giữ theo prototype. Đăng nhập và Đăng ký cũng dùng `@/ui`, chung khung `features/auth/auth-frame.tsx`.
- Không viết `style={({ pressed }) => …}` cho `Pressable`: NativeWind làm mất hết kiểu trên máy thật mà bản web vẫn đúng. Dùng `Press`; ESLint chặn cách viết cũ.
- Dữ liệu đọc qua `useLoad` (`src/lib/query.ts`): mở lại màn thấy ngay dữ liệu cũ rồi tải mới. Đăng xuất thì xóa sạch.

## 6. Kiểm thử

`pnpm --filter @homecare/mobile lint`, `typecheck`, `test`. Test là hàm thuần chạy bằng Jest, không dựng giao diện; vân tay, camera, GPS nền và thông báo đẩy phải thử trên máy thật.
