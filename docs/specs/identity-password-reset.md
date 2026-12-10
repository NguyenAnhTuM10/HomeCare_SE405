# Spec: Quên mật khẩu qua email + đổi mật khẩu (HC-22)

- Module: identity · Người phụ trách: TV1 · Trạng thái: **Đã xong** (10/12/2026)
- Liên quan: [HC-22](../../docs/team.md), [identity.md](identity.md), [ADR-0004](../adr/0004-auth-tokens.md), HC-89 (màn hình app)
- Code: `backend/src/modules/identity/password-reset.service.ts`, `backend/src/common/mail/mail.service.ts`, `packages/shared/src/auth.ts`, `backend/prisma/schema/identity.prisma`, `backend/test/auth.e2e-spec.ts`

## 1. Mục tiêu

Người dùng quên mật khẩu phải lấy lại được tài khoản bằng **email thật** (Mailpit ở dev/staging), và người đang đăng nhập phải đổi được mật khẩu của chính mình:

- Liên kết đặt lại dùng **một lần**, có hạn 30 phút, server chỉ lưu **hash** (như refresh token).
- Không dùng được endpoint "quên mật khẩu" để dò xem email nào có tài khoản.
- Đặt lại xong thì **mọi phiên** của tài khoản bị thu hồi; đổi mật khẩu thì giữ thiết bị đang thao tác, thu hồi các thiết bị khác.
- Không đổi schema cũ (chỉ thêm bảng), không cần client gửi id/giá trị trạng thái nào.

## 2. Phạm vi

|                   |                                                                                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Trong phạm vi** | API `forgot-password` (gửi email), `reset-password` (token một lần), `change-password` (cần mật khẩu hiện tại); audit + outbox; spec này |
| **Ngoài phạm vi** | Màn hình quên/đặt lại/đổi mật khẩu trên app (HC-89); email chào mừng, xác minh email bằng OTP; lịch sử mật khẩu                          |

## 3. Luồng người dùng

```mermaid
sequenceDiagram
  participant U as Người dùng
  participant A as API
  participant P as Postgres
  participant M as Mailpit/SMTP
  U->>A: POST /auth/forgot-password {email}
  A->>P: tìm user ACTIVE theo email
  A->>P: transaction: vô hiệu link cũ + tạo link mới (hash) + audit + outbox
  A->>M: email chứa link ?token=<raw>
  A-->>U: 202 (giống nhau dù email có tồn tại hay không)
  U->>A: POST /auth/reset-password {token, newPassword}
  A->>P: transaction: giành token (used_at), đổi password_hash, đốt link còn lại, audit, outbox
  A-->>U: 204
  A->>P: thu hồi mọi session + Redis (access token chết ngay)
  U->>A: POST /auth/change-password {currentPassword, newPassword} (Bearer)
  A->>P: kiểm argon2 mật khẩu hiện tại; transaction: đổi hash, audit, outbox
  A-->>U: 204; thu hồi các session khác, giữ thiết bị hiện tại
```

1. Người dùng nhập email ở màn quên mật khẩu → nhận email có liên kết `PASSWORD_RESET_URL?token=...`.
2. Mở liên kết, nhập mật khẩu mới → đăng nhập lại trên mọi thiết bị.
3. Đang đăng nhập, nhập mật khẩu hiện tại + mật khẩu mới ở màn đổi mật khẩu.

## 4. API (hợp đồng)

| Method | Path                         | Vai trò                                  | Request (zod, `.strict()`) | Response   | Lỗi (`code`)                                                                        |
| ------ | ---------------------------- | ---------------------------------------- | -------------------------- | ---------- | ----------------------------------------------------------------------------------- |
| POST   | /api/v1/auth/forgot-password | public, 5 lần/phút/IP                    | `forgotPasswordSchema`     | 202 (rỗng) | `VALIDATION_FAILED`; **không** báo email không tồn tại                              |
| POST   | /api/v1/auth/reset-password  | public, 10 lần/phút/IP                   | `resetPasswordSchema`      | 204        | `AUTH_RESET_TOKEN_INVALID` (400), `VALIDATION_FAILED`                               |
| POST   | /api/v1/auth/change-password | mọi vai trò đã đăng nhập, 10 lần/phút/IP | `changePasswordSchema`     | 204        | `UNAUTHENTICATED` (401), `AUTH_CURRENT_PASSWORD_INVALID` (400), `VALIDATION_FAILED` |

- `forgotPasswordSchema = { email }`; `resetPasswordSchema = { token, newPassword }`; `changePasswordSchema = { currentPassword, newPassword }`.
- Mật khẩu mới dùng chung `passwordSchema` với đăng ký (≥ 8 ký tự, có chữ cái và chữ số).
- Client chỉ gửi email/token/mật khẩu; **không** gửi `userId`, `role`, `expiresAt`… Field lạ → 400.

## 5. Dữ liệu

Bảng mới trong `backend/prisma/schema/identity.prisma` (migration `20261210000000_password_reset_tokens`, chỉ thêm bảng nên tương thích ngược):

| Bảng                    | Nội dung                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| `password_reset_tokens` | `user_id` (FK, cascade), `token_hash` (unique, SHA-256), `expires_at`, `used_at`, `created_at` |

Cấu hình mới (`backend/src/common/config/env.schema.ts`, `.env.example`):

| Biến                         | Mặc định                               | Ý nghĩa                                                       |
| ---------------------------- | -------------------------------------- | ------------------------------------------------------------- |
| `SMTP_HOST`                  | (không đặt)                            | Đặt = gửi email thật. Không đặt → ghi log và bỏ qua (test/CI) |
| `SMTP_PORT`                  | `1025`                                 | Mailpit ở dev                                                 |
| `SMTP_FROM`                  | `HomeCare <no-reply@homecare.test>`    | Người gửi                                                     |
| `PASSWORD_RESET_URL`         | `http://localhost:3020/reset-password` | Trang nhận `?token=`                                          |
| `PASSWORD_RESET_TTL_MINUTES` | `30`                                   | Thời hạn liên kết                                             |

Phụ thuộc mới: `nodemailer` (+ `@types/nodemailer`) trong `backend`.

## 6. Quy tắc nghiệp vụ & chống bypass

- **Không dò tài khoản:** `forgot-password` luôn 202, kể cả email không tồn tại / tài khoản `LOCKED`; phản hồi không chứa token.
- **Token một lần:** mỗi link là 32 byte ngẫu nhiên (base64url); server lưu SHA-256. Dùng `updateMany({ id, usedAt: null })` để **giành** token — hai request đồng thời, chỉ một thắng (request thua nhận `AUTH_RESET_TOKEN_INVALID`).
- **Link mới nhất thắng:** yêu cầu mới đánh dấu `used_at` cho mọi link còn treo của tài khoản, nên link cũ (có thể đã lộ) chết.
- **Đặt lại = đăng xuất mọi nơi:** đổi `password_hash` xong thu hồi mọi session (Postgres + Redis) → access token cũ 401 ngay trên mọi replica.
- **Đổi mật khẩu phải biết mật khẩu hiện tại** (session bị đánh cắp không đổi được); giữ `sid` hiện tại, thu hồi các session khác; các link đặt lại đang treo cũng bị đốt.
- **Không lộ email trong outbox:** payload event chỉ có `userId`; nội dung email (chứa token thật) chỉ đi qua SMTP, không lưu DB.
- **Email lỗi không làm hỏng yêu cầu:** SMTP ném lỗi thì ghi log, vẫn 202 (tránh vừa lộ tài khoản vừa lộ trạng thái hệ thống).
- **Transaction:** thay đổi (`users.password_hash` / `password_reset_tokens`) + audit + outbox trong **một** `prisma.$transaction`. Việc thu hồi session chạy sau transaction qua `TokenService` (Redis không tham gia transaction Postgres — giống luồng khóa tài khoản).
- **Throttle:** 5 lần/phút/IP cho gửi email (chống spam hộp thư), 10 lần/phút cho reset/đổi mật khẩu.

## 7. Event

- Phát (outbox, cùng transaction):
  - `identity.password_reset_requested { userId, expiresAt }`
  - `identity.password_reset_completed { userId }`
  - `identity.password_changed { userId }`
- Tiêu thụ: chưa có. Email đặt lại được gửi trực tiếp trong request (không qua outbox) vì token thật **không được** ghi vào DB.

## 8. Kiểm thử

- **Unit — `mail.service.spec.ts` (2):** không có `SMTP_HOST` thì bỏ qua (trả false, không tạo transport); có SMTP thì gửi đúng người gửi/tiêu đề/link, escape tên người dùng trong HTML.
- **Unit — `password-reset.service.spec.ts` (11):** lưu hash chứ không lưu token, audit + outbox cùng transaction; email lạ/bị khóa im lặng; SMTP lỗi vẫn 202; token lạ/hết hạn/đã dùng/thua race bị từ chối; reset đốt mọi link và thu hồi mọi session; đổi mật khẩu sai hiện tại → `AUTH_CURRENT_PASSWORD_INVALID`; đổi mật khẩu giữ thiết bị hiện tại, thu hồi thiết bị khác.
- **E2E — `backend/test/auth.e2e-spec.ts` (5 ca mới, Postgres + Redis thật):**
  1. `forgot-password` trả cùng response cho email có/không có trong hệ thống, token không nằm trong body, ghi audit + outbox.
  2. Field lạ (`userId`, `role`) → 400, không thể chỉ định nạn nhân.
  3. Đặt lại bằng token chèn sẵn: 204, mật khẩu cũ 401, mật khẩu mới đăng nhập được, **mọi** access token cũ 401, dùng lại token → 400 `AUTH_RESET_TOKEN_INVALID`.
  4. Token hết hạn → 400.
  5. `change-password`: 401 khi chưa đăng nhập, 400 khi sai mật khẩu hiện tại, 204 khi đúng; thiết bị hiện tại vẫn dùng được, thiết bị khác 401.
- **Kiểm kê route:** hai route `@Public` mới được thêm vào `PUBLIC_ROUTES` trong `route-access.e2e-spec.ts`.

## 9. Câu hỏi mở

- [ ] HC-89: dựng màn quên/đặt lại/đổi mật khẩu trên app, so sánh ≥ 90% với prototype.
- [ ] Dọn định kỳ `password_reset_tokens` đã hết hạn (job của worker).
- [ ] Khi có SMTP thật cho production: cấu hình TLS/auth trong `MailService`, bắt buộc `SMTP_HOST` ở production.
