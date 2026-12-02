# Spec: Khóa tạm đăng nhập theo (định danh + IP)

- Module: identity · Người phụ trách: TV1 · Trạng thái: **Đã xong** (2026-12-02)
- Liên quan: [identity.md](identity.md), lỗi kiểm thử 22/11 ([testing/2026-11-22-quan-tri.md](../testing/2026-11-22-quan-tri.md) mục ghi chú)
- Code: `backend/src/modules/identity/{auth.service,login-throttle.service,users-admin.service}.ts`, `packages/shared/src/auth.ts`, `frontend/src/pages/admin/AdminUsersPage.tsx`

## 1. Mục tiêu

Sai mật khẩu nhiều lần phải chặn được việc dò mật khẩu **mà không cho phép bất kỳ ai khóa tài khoản người khác**. Trước đây bộ đếm chỉ theo định danh: 5 lần sai từ bất kỳ IP nào là chủ tài khoản bị 429 trong 15 phút ở mọi nơi, và nút "Mở khóa" của admin không gỡ được.

Thành công đo được: kẻ tấn công từ IP khác không làm chủ tài khoản bị khóa; admin gỡ được khóa tạm (có audit).

## 2. Phạm vi

- **Trong phạm vi:** bộ đếm theo (định danh + IP) và theo IP; API + nút admin "Gỡ khóa tạm"; mở khóa tài khoản (`status → ACTIVE`) cũng gỡ khóa tạm; audit + outbox.
- **Ngoài phạm vi:** captcha, khóa vĩnh viễn theo thiết bị, đổi ngưỡng qua biến môi trường.

## 3. Luồng

1. Người dùng `POST /auth/login` (định danh đã chuẩn hóa NFKC + hoa/thường như cũ).
2. Server kiểm tra 2 bộ đếm Redis: cặp `(định danh, IP)` và IP. Cặp chạm 5 lần **hoặc** IP chạm 20 lần → 429 `RATE_LIMITED`.
3. Sai mật khẩu → tăng cả hai bộ đếm (kể cả khi định danh không tồn tại, để không lộ tài khoản nào là thật), TTL 15 phút tính từ lần sai cuối.
4. Đăng nhập đúng → xóa bộ đếm của **cặp** đó (không đụng bộ đếm của IP khác).
5. Admin: nút "Gỡ khóa tạm" (`POST /admin/users/:id/login-lock/clear`) hoặc "Mở khóa" (`PATCH .../status` = `ACTIVE`) → xóa mọi bộ đếm của tài khoản; ghi audit + outbox. Bộ đếm theo IP **không** bị xóa (thuộc về địa chỉ nguồn, không phải nạn nhân).

## 4. API (hợp đồng)

| Method | Path                                     | Vai trò | Request (`zod .strict()`)         | Response               | Lỗi (`code`)                                  |
| ------ | ---------------------------------------- | ------- | --------------------------------- | ---------------------- | --------------------------------------------- |
| POST   | /api/v1/admin/users/:id/login-lock/clear | ADMIN   | `clearLoginLockSchema` `{reason}` | `ClearLoginLockResult` | `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_FAILED` |

`GET /admin/users` trả thêm `loginLocked: boolean` cho từng dòng (để hiện nhãn "Khóa tạm" và nút gỡ).
`PATCH /admin/users/:id/status` với `status = ACTIVE` giờ gỡ luôn khóa tạm; audit ghi thêm `loginLockCleared`.

## 5. Dữ liệu

Không đổi schema Prisma (không cần migration). Redis:

| Key                              | Kiểu   | Nội dung                                            |
| -------------------------------- | ------ | --------------------------------------------------- |
| `auth:login-fail:id:<định danh>` | hash   | field = IP, value = số lần sai của cặp; TTL 15 phút |
| `auth:login-fail:ip:<ip>`        | string | số lần sai từ IP đó (mọi định danh); TTL 15 phút    |

Thay cho key cũ `auth:login-fail:<định danh>` (đã bỏ). Key cũ tự hết hạn sau 15 phút nên không cần dọn.

## 6. Quy tắc nghiệp vụ & chống bypass

- Định danh dùng **cùng một** chuỗi chuẩn hóa cho tra tài khoản và bộ đếm → không né khóa bằng hoa/thường hay Unicode trông giống nhau.
- Khóa theo cặp nghĩa là tấn công từ IP A chỉ khóa cặp `(nạn nhân, A)`; chủ tài khoản ở IP B vẫn đăng nhập được (không còn DoS chéo).
- Trần theo IP (20 lần/15 phút) chặn dò nhiều tài khoản từ một nguồn; Throttler theo route và Nginx vẫn giữ nguyên.
- Logout / IP không đổi được qua client: IP lấy từ `req.ip` (tin `X-Forwarded-For` đúng số hop `TRUST_PROXY`).
- Chỉ `ADMIN` gọi được route gỡ khóa (`@Roles('ADMIN')`); lý do bắt buộc, lưu audit `admin.login_lock_cleared`.
- Xóa khóa tạm không đổi `status` và không thu hồi phiên; khóa/mở khóa tài khoản vẫn như cũ.

## 7. Event

- `identity.login_lock_cleared { userId, email, reason, cleared }` qua outbox, **cùng transaction** với audit.

## 8. Kiểm thử

- **Unit** (`login-throttle.service.spec.ts`): 4 lần sai chưa khóa; 5 lần khóa cặp; IP khác không bị khóa; IP thứ 20 khóa cả IP; `clearPair` chỉ xóa một IP; `clearForUser` xóa cả email và mã KTV (sau chuẩn hóa); tài khoản chưa từng bị khóa trả `false`.
- **E2E** (`backend/test/auth.e2e-spec.ts`): sai 5 lần từ IP tấn công → 429 ở IP đó nhưng chủ tài khoản `200` từ IP khác; admin gỡ khóa tạm → đăng nhập lại được ngay, có audit + outbox, danh sách trả `loginLocked`; admin "Mở khóa" (`ACTIVE`) gỡ luôn khóa tạm; khách hàng gọi route gỡ khóa → 403; body có field lạ → 400.

## 9. Câu hỏi mở

- [ ] Có nên trả `Retry-After` (giây) ở 429 để app hiển thị đếm ngược?
- [ ] Thông báo cho người dùng khi bị khóa tạm (dùng event `identity.login_lock_cleared` / thêm event `login_lock_triggered`)?
