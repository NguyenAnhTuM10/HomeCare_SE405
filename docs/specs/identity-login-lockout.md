# Spec: Khóa tạm đăng nhập theo (định danh + IP)

- Module: identity · Người phụ trách: TV1 · Trạng thái: **Đã xong** (2026-12-02)
- Liên quan: [identity.md](identity.md), lỗi kiểm thử 22/11 ([testing/2026-11-22-quan-tri.md](../testing/2026-11-22-quan-tri.md) mục ghi chú)
- Code: `backend/src/modules/identity/{auth.service,login-throttle.service,users-admin.service}.ts`, `packages/shared/src/auth.ts`, `frontend/src/pages/admin/AdminUsersPage.tsx`

## 1. Mục tiêu

Sai mật khẩu nhiều lần phải chặn được việc dò mật khẩu **mà không cho phép bất kỳ ai khóa tài khoản người khác**. Trước đây bộ đếm chỉ theo định danh: 5 lần sai từ bất kỳ IP nào là chủ tài khoản bị 429 trong 15 phút ở mọi nơi, và nút "Mở khóa" của admin không gỡ được.

Thành công đo được: kẻ tấn công từ IP khác không làm chủ tài khoản bị khóa; dò rải IP bị làm chậm chứ không khóa được chủ tài khoản; admin gỡ được khóa tạm (có audit).

## 2. Phạm vi

- **Trong phạm vi:** bộ đếm theo (định danh + IP), theo IP, và trần tổng theo tài khoản; API + nút admin "Gỡ khóa tạm"; mở khóa tài khoản (`status → ACTIVE`) cũng gỡ khóa tạm; audit + outbox.
- **Ngoài phạm vi:** captcha, khóa vĩnh viễn theo thiết bị, đổi ngưỡng qua biến môi trường.

## 3. Luồng

1. Người dùng `POST /auth/login` (định danh đã chuẩn hóa NFKC + hoa/thường như cũ).
2. Server kiểm tra 3 bộ đếm Redis: cặp `(định danh, IP)`, IP, và tổng theo tài khoản. Cặp chạm 5 lần **hoặc** IP chạm 20 lần → 429 `RATE_LIMITED`.
3. Tổng theo tài khoản chạm 40 lần (mọi IP) → server **chờ thêm 1 giây** trước khi kiểm tra mật khẩu, **không** trả 429. Nhờ vậy kẻ tấn công đổi IP liên tục vẫn bị làm chậm, còn chủ tài khoản thì không bị khóa oan (rủi ro còn lại: họ đăng nhập chậm hơn 1 giây).
4. Sai mật khẩu → tăng cả ba bộ đếm (kể cả khi định danh không tồn tại, để không lộ tài khoản nào là thật), TTL 15 phút tính từ lần sai cuối của **chính bộ đếm đó**.
5. Đăng nhập đúng → xóa bộ đếm của **cặp** đó và bộ đếm tổng của tài khoản (không đụng bộ đếm của IP khác).
6. Admin: nút "Gỡ khóa tạm" (`POST /admin/users/:id/login-lock/clear`) hoặc "Mở khóa" (`PATCH .../status` = `ACTIVE`) → xóa mọi bộ đếm của tài khoản; ghi audit + outbox. Bộ đếm theo IP **không** bị xóa (thuộc về địa chỉ nguồn, không phải nạn nhân).

## 4. API (hợp đồng)

| Method | Path                                     | Vai trò | Request (`zod .strict()`)         | Response               | Lỗi (`code`)                                  |
| ------ | ---------------------------------------- | ------- | --------------------------------- | ---------------------- | --------------------------------------------- |
| POST   | /api/v1/admin/users/:id/login-lock/clear | ADMIN   | `clearLoginLockSchema` `{reason}` | `ClearLoginLockResult` | `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_FAILED` |

`GET /admin/users` trả thêm `loginLocked: boolean` cho từng dòng (để hiện nhãn "Khóa tạm" và nút gỡ).
`PATCH /admin/users/:id/status` với `status = ACTIVE` giờ gỡ luôn khóa tạm; audit ghi thêm `loginLockCleared`.

Route gỡ khóa nằm trong `UsersAdminController` đã có `@Roles('ADMIN')` ở cấp class, nên thỏa quy ước mỗi route đúng một trong `@Public()` / `@Authenticated()` / `@Roles(...)`.

## 5. Dữ liệu

Không đổi schema Prisma (không cần migration). Redis:

| Key                                     | Kiểu   | Nội dung                                                       |
| --------------------------------------- | ------ | -------------------------------------------------------------- |
| `auth:login-fail:pair:<định danh>:<ip>` | string | số lần sai của một cặp; TTL 15 phút riêng của cặp              |
| `auth:login-fail:pairs:<định danh>`     | set    | các IP đã có bộ đếm của định danh (để admin gỡ không cần SCAN) |
| `auth:login-fail:ip:<ip>`               | string | số lần sai từ IP đó (mọi định danh); TTL 15 phút               |
| `auth:login-fail:acct:<định danh>`      | string | tổng số lần sai của tài khoản từ mọi IP; TTL 15 phút           |

Thay cho key cũ `auth:login-fail:<định danh>` và hash `auth:login-fail:id:<định danh>` (đã bỏ). Key cũ tự hết hạn sau 15 phút nên không cần dọn.

Mỗi cặp có key riêng nên một IP liên tục nhập sai **không** làm mới TTL bộ đếm của IP khác; trước đây `EXPIRE` trên cả hash khiến mọi field sống mãi trong lúc bị tấn công.

Admin gỡ khóa bằng **một** `EVAL` (Lua): đọc set IP và xóa bộ đếm của từng cặp chạy nguyên tử. Nếu đọc set rồi mới `DEL` bằng nhiều lệnh, một lượt đăng nhập sai xen giữa hai bước sẽ tạo cặp mới mà lệnh `DEL` không biết → admin thấy `cleared: true` nhưng cặp đó vẫn bị khóa. Với `EVAL`, lượt sai hoặc xảy ra trước (bị xóa cùng) hoặc sau (khóa lại một cách trung thực).

## 6. Quy tắc nghiệp vụ & chống bypass

- Định danh dùng **cùng một** chuỗi chuẩn hóa cho tra tài khoản và bộ đếm → không né khóa bằng hoa/thường hay Unicode trông giống nhau.
- Khóa theo cặp nghĩa là tấn công từ IP A chỉ khóa cặp `(nạn nhân, A)`; chủ tài khoản ở IP B vẫn đăng nhập được (không còn DoS chéo).
- Trần theo IP (20 lần/15 phút) chặn dò nhiều tài khoản từ một nguồn.
- Trần tổng theo tài khoản (40 lần/15 phút, mọi IP) chỉ **làm chậm** (thêm 1 giây/lần thử), không khóa: kẻ tấn công phân tán phải trả giá bằng thời gian, còn chủ tài khoản không bị 429. Đây là mức đánh đổi đã chốt thay cho captcha (ngoài phạm vi).
- Logout / IP không đổi được qua client: IP lấy từ `req.ip` (tin `X-Forwarded-For` đúng số hop `TRUST_PROXY`).
- Chỉ `ADMIN` gọi được route gỡ khóa (`@Roles('ADMIN')`); lý do bắt buộc, lưu audit `admin.login_lock_cleared`.
- Xóa khóa tạm không đổi `status` và không thu hồi phiên; khóa/mở khóa tài khoản vẫn như cũ.

### Cấu hình triển khai: `TRUST_PROXY`

`TRUST_PROXY` (mặc định `0`) là số hop proxy tin cho `X-Forwarded-For`; `backend/src/bootstrap.ts` đặt `app.set('trust proxy', TRUST_PROXY)`.

- Chạy sau Nginx/LB **bắt buộc** đặt `TRUST_PROXY=1` (như `infra/docker-compose.stack.yml`). Để `0` thì `req.ip` là IP của Nginx cho mọi request → ai sai 20 lần cũng khóa **toàn bộ** người dùng, và bộ đếm theo IP mất tác dụng.
- Chạy trực tiếp không có proxy (máy dev) thì để `0`, vì tin `X-Forwarded-For` khi không có proxy nghĩa là client tự đặt IP của mình.
- Chưa chặn khởi động khi production thiếu biến này để không làm gãy deploy trực tiếp; đây là **rủi ro vận hành đã biết**, đã ghi ở `.env.example` và trong `env.schema.ts`.

## 7. Event

- `identity.login_lock_cleared { userId, reason, cleared }` qua outbox, **cùng transaction** với audit. Không kèm email: consumer chỉ cần id, tránh đưa PII vào payload.

## 8. Kiểm thử

- **Unit** (`login-throttle.service.spec.ts`): 4 lần sai chưa khóa; 5 lần khóa cặp; IP khác không bị khóa; IP thứ 20 khóa cả IP; chạm trần tổng 40 lần chỉ làm chậm (`extraDelayMs`), không khóa, và không ảnh hưởng tài khoản khác; một cặp nhập sai không làm mới TTL của cặp khác; `clearPair` chỉ xóa một IP; `clearForUser` xóa cả email và mã KTV (sau chuẩn hóa); tài khoản chưa từng bị khóa trả `false`; một lượt đăng nhập sai chen vào giữa lúc gỡ khóa không để lại cặp bị khóa ẩn.
- **E2E** (`backend/test/auth.e2e-spec.ts`): sai 5 lần từ IP tấn công → 429 ở IP đó nhưng chủ tài khoản `200` từ IP khác; admin gỡ khóa tạm → đăng nhập lại được ngay, có audit + outbox, danh sách trả `loginLocked`; admin "Mở khóa" (`ACTIVE`) gỡ luôn khóa tạm; lượt đăng nhập sai chạy song song với lúc admin gỡ khóa không tạo ra trạng thái "console báo đã mở nhưng IP vẫn bị 429"; khách hàng gọi route gỡ khóa → 403; body có field lạ → 400.

## 9. Câu hỏi mở

- [ ] Có nên trả `Retry-After` (giây) ở 429 để app hiển thị đếm ngược?
- [ ] Thông báo cho người dùng khi bị khóa tạm (dùng event `identity.login_lock_cleared` / thêm event `login_lock_triggered`)?
