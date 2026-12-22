# Spec: App — đăng nhập lại bằng vân tay / Face ID — HC-46

- Module: mobile (gói 4, luồng đăng nhập) · Vùng code: `mobile/src/lib/biometric.ts`, `mobile/src/auth/auth-context.tsx`, `mobile/src/features/auth/`, `mobile/src/features/customer/profile`, `mobile/src/features/technician/profile`
- Liên quan: HC-15 (khung app), HC-74 (trả một chạm dùng lại cách xác thực này), ADR-0004 (refresh token trong SecureStore)
- Trạng thái: Đã xong (2026-12-22)

## 1. Mục tiêu

- Mở app lại khi đã bật vân tay/Face ID thì không phải gõ mật khẩu.
- Người dùng tắt/bật được trong Hồ sơ (cả khách và thợ).

## 2. Hành vi

- Cờ bật/tắt `homecare.biometric_enabled` lưu trong SecureStore. Refresh token vẫn nằm nguyên ở khóa `homecare.refresh_token` của `api-client` (không đổi ADR-0004, không ghi ra nơi khác).
- **Khi mở app:**
  1. Nếu cờ đang bật, máy có cảm biến + đã đăng ký vân tay/Face ID, và còn refresh token đã lưu → gọi `LocalAuthentication.authenticateAsync({ promptMessage: 'Mở khóa HomeCare' })`.
  2. Xác thực thành công → `refreshSession()` như bình thường, vào thẳng app.
  3. Hủy/sai vân tay → giữ refresh token, hiện màn đăng nhập có nút **"Mở khóa bằng vân tay / Face ID"**. Nút này xác thực rồi `refreshSession()`.
  4. Cờ tắt, hoặc không có cảm biến, hoặc không còn token (đã đăng xuất) → luồng cũ (tự gia hạn nếu còn token, không thì màn đăng nhập).
- **Bật trong Hồ sơ:** cần máy có cảm biến + đã đăng ký vân tay/Face ID, còn refresh token đã lưu (tức đang "Ghi nhớ đăng nhập"), và một lần xác thực thành công. Thiếu điều kiện nào cũng không lưu cờ và hiện thông báo rõ.
- **Tắt trong Hồ sơ:** xóa cờ ngay; lần mở sau dùng luồng thường.
- Đăng xuất xóa refresh token; cờ vân tay giữ nguyên nhưng không có token thì app không hỏi vân tay.
- iPhone dùng Expo Go không có Face ID → demo trên Android; bản build native có plugin `expo-local-authentication` (`faceIDPermission` trong `app.json`).

## 3. Giao diện

- `BiometricCard` (`mobile/src/features/auth/biometric-card.tsx`) dùng chung cho Hồ sơ khách (`customer/profile`) và Hồ sơ thợ (`technician/profile`): thẻ giống các thẻ Hồ sơ hiện có (viền `rounded-3xl`, nền trắng, icon `Fingerprint`), công tắc `Switch`, thông báo trạng thái.
- Nút mở khóa ở màn đăng nhập (`login/index.tsx`) chỉ hiện khi đủ 3 điều kiện như mục 2.

## 4. Kiểm thử

- Unit (`mobile/src/lib/biometric.spec.ts`): thiếu phần cứng/chưa đăng ký → `unavailable`, không lưu cờ; hủy hộp thoại → `cancelled`, không lưu cờ; thành công → lưu `'1'`, đọc lại `true`; tắt → xóa cờ, đọc lại `false`.
- Thủ công (Android, khi có thiết bị): đăng nhập có "Ghi nhớ đăng nhập" → Hồ sơ → bật vân tay → tắt hẳn app → mở lại thấy hộp thoại vân tay → vào thẳng app; hủy hộp thoại → màn đăng nhập có nút mở khóa; tắt trong Hồ sơ → mở lại không hỏi vân tay.
