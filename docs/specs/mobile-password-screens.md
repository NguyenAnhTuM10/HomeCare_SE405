# Spec: App — quên mật khẩu, đặt lại mật khẩu và đổi mật khẩu — HC-89

- Module: mobile (auth + hồ sơ) · Gói 4 · Trạng thái: **Đã xong màn app** (17/12/2026)
- Liên quan: HC-22 ([identity-password-reset.md](identity-password-reset.md)), HC-15, HC-32, HC-90
- Code: `mobile/src/features/auth/forgot-password`, `mobile/src/features/auth/reset-password`,
  `mobile/src/features/auth/change-password`, `mobile/src/app/reset-password.tsx`,
  `mobile/src/lib/api-client.ts`, `backend/src/common/config/env.schema.ts`, `.env.example`

## 1. Mục tiêu

- Màn **Quên mật khẩu**: nhập email, gửi yêu cầu tới `POST /auth/forgot-password`, luôn hiện trạng thái "kiểm tra
  email" dù email có tồn tại hay không (chống dò tài khoản — HC-22).
- Màn **Đặt lại mật khẩu**: mở từ liên kết trong email bằng deep link `homecare://reset-password?token=...`; nhập
  mật khẩu mới + nhập lại; gọi `POST /auth/reset-password`; thành công thì xoá phiên cục bộ (mọi phiên đã bị server
  thu hồi) và quay về đăng nhập.
- Mục **Đổi mật khẩu** trong Hồ sơ của cả khách và thợ: nhập mật khẩu hiện tại + mật khẩu mới + nhập lại; gọi
  `POST /auth/change-password`; thiết bị hiện tại vẫn đăng nhập, thiết bị khác bị đăng xuất.

## 2. Giao diện (theo prototype `legacy/web/src/features/auth/pages/ForgotPasswordPage.tsx`)

| Màn              | Nội dung chính                                                                                                                                                                                              |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Quên mật khẩu    | Khối "Khôi phục tài khoản của bạn", 3 dòng tính năng; form "Quên mật khẩu" / "Nhập email để nhận hướng dẫn đặt lại mật khẩu"; label Email + icon Mail; nút "Gửi liên kết" + icon Send; "Quay lại đăng nhập" |
| Đã gửi email     | "Kiểm tra email của bạn", email đã nhập, nhắc liên kết dùng một lần/30 phút, nút "Quay lại đăng nhập"                                                                                                       |
| Đặt lại mật khẩu | Header "Đặt lại mật khẩu"; form Mật khẩu mới + Nhập lại; hiện/ẩn mật khẩu; lỗi liên kết hết hạn có nút quay lại                                                                                             |
| Đổi mật khẩu     | Thẻ trong Hồ sơ có nút "Đổi mật khẩu"; mở form Mật khẩu hiện tại / Mật khẩu mới / Nhập lại; Hủy / Lưu mật khẩu mới                                                                                          |

Trên điện thoại giữ màu, chữ, icon của prototype (xanh `blue-600`, chữ `slate`, nút bo tròn `rounded-2xl`); panel
giới thiệu đổi thành dải màu xanh ở đầu màn để vừa khung điện thoại (giống cách màn đăng nhập đã làm).

## 3. Luồng & kỹ thuật

- Route deep link: `mobile/src/app/reset-password.tsx` (ngoài 2 nhóm bảo vệ) + đăng ký `<Stack.Screen name="reset-password" />`
  trong `mobile/src/app/_layout.tsx`, đọc `token` bằng `useLocalSearchParams`.
- `PASSWORD_RESET_URL` mặc định đổi thành `homecare://reset-password` (vẫn nhận URL `https://...` cho production nếu
  muốn mở bằng trình duyệt). Email chứa `${PASSWORD_RESET_URL}?token=<raw>` như HC-22.
- Client dùng zod schema chung (`forgotPasswordSchema`, `resetPasswordSchema`, `changePasswordSchema`) để kiểm tra
  trước khi gọi API; lỗi API hiển thị theo `message`/`details` của `ApiError`.
- `resetPasswordWithToken` sau khi server trả 204 gọi `clearSession()` + `emitSession(null)` để app không giữ phiên cũ.
- `ChangePasswordCard` dùng chung cho `mobile/src/features/customer/profile/index.tsx` và
  `mobile/src/features/technician/profile/index.tsx`.

## 4. Kiểm thử

- Mobile: `pnpm --filter @homecare/mobile typecheck` và `lint` xanh.
- Backend: typecheck xanh; các ca `forgot-password/reset-password/change-password` của HC-22 vẫn giữ nguyên
  (`backend/test/auth.e2e-spec.ts`, `password-reset-mail.e2e-spec.ts`).
- Đã chạy trên Expo web (khung điện thoại 390×844, API + Mailpit thật): gửi email từ màn Quên mật khẩu → Mailpit có
  link `homecare://reset-password?token=...` → mở đúng màn Đặt lại → đặt lại xong gọi API bằng token cũ trả 401 →
  đăng nhập bằng mật khẩu mới → đổi mật khẩu trong Hồ sơ và đăng nhập lại bằng mật khẩu cũ (200), mật khẩu tạm bị từ
  chối (401). Ảnh: `docs/screenshots/hc89-*.png`.
- Chưa kiểm tra được trên điện thoại thật/emulator (môi trường không có thiết bị): cần bấm link `homecare://` trong
  Mailpit trên máy thật để xác nhận app mở màn đặt lại ngoài màn hình khóa.
