# Spec: Bootstrap DB production — admin đầu tiên + danh mục dịch vụ (HC-114)

- Vùng code: `backend/prisma/bootstrap.ts`, `backend/src/common/bootstrap`, `backend/prisma/seed.ts`, `package.json`, `.env.example`
- Trạng thái: Đã triển khai

## 1. Mục tiêu

Lệnh `pnpm db:bootstrap` dựng một DB production trắng sau `pnpm db:deploy`: tạo **admin đầu tiên** từ biến môi trường và nạp **danh mục dịch vụ thật** (services, checklist template v1, add-on, urgency/room sửa chữa, catalog settings, bảng tra chu kỳ thiết bị). Không tạo dữ liệu mẫu (không khách/thợ mẫu, không lịch đặt, giao dịch, voucher, booking giả lập). Chạy lại không sinh bản ghi trùng.

## 2. Cách dùng

```bash
BOOTSTRAP_ADMIN_EMAIL=admin@congty.vn \
BOOTSTRAP_ADMIN_PASSWORD='<mật khẩu mạnh>' \
BOOTSTRAP_ADMIN_NAME='Quản trị HomeCare' \
pnpm db:bootstrap
```

- Script root: `pnpm db:bootstrap` → `pnpm --filter @homecare/backend db:bootstrap` → `tsx prisma/bootstrap.ts`.
- Biến môi trường (thêm vào `.env.example`, không có giá trị mặc định cho email/mật khẩu): `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, `BOOTSTRAP_ADMIN_NAME` (mặc định "Quản trị HomeCare").
- Script chạy `validateEnv(process.env)` trước; khi `NODE_ENV=production`, secret mặc định của JWT/VNPay/S3 hoặc `COOKIE_SECURE=false` bị từ chối (CLAUDE.md quy tắc 8). Ngoài ra `resolveBootstrapInput` từ chối mật khẩu admin mặc định/kiểu `change-me` và yêu cầu ≥ 12 ký tự có chữ + số ở production (development/test: ≥ 8).
- Email admin đã thuộc về tài khoản không phải ADMIN → lỗi, không ghi đè.

## 3. Idempotent (AC1)

- Admin: tìm theo `email`; có rồi thì dùng lại, không tạo mới, không đổi mật khẩu, không ghi audit lần hai. Lần đầu tạo user role `ADMIN`, status `ACTIVE`, mật khẩu băm argon2; ghi audit `identity.admin_bootstrapped` trong cùng transaction (không ghi mật khẩu vào metadata).
- Danh mục: `upsert` theo khóa duy nhất (`Service.code`, `ChecklistTemplate(serviceId, version=1)`, `AddOn.code`, `RepairUrgency.code`, `RepairRoom.label`, `CatalogSetting.key`, `DeviceType.type`) với `update: {}` → không tạo thêm, không đổi số bản ghi khi chạy lần 2.
- Dữ liệu danh mục tách sang `backend/src/common/bootstrap/catalog-data.ts`, dùng chung với `backend/prisma/seed.ts` (seed dev vẫn tạo thêm tài khoản mẫu/lịch giả lập như cũ).

## 4. Tiêu chí nghiệm thu

- AC1: chạy 2 lần trên DB trắng, số bản ghi các bảng không đổi sau lần 2 (e2e `bootstrap-db.e2e-spec.ts` so sánh snapshot).
- AC2: đăng nhập web admin bằng email/mật khẩu vừa tạo thành công (`POST /api/v1/auth/login` trả 200, role ADMIN, accessToken; e2e có kiểm argon2 + login).
- AC3: `NODE_ENV=production` với secret mặc định (JWT dev, VNPay dev, mật khẩu admin mặc định) bị từ chối; unit `bootstrap-database.spec.ts` + `env.schema.spec.ts`.

## 5. Kiểm thử

- Unit: `backend/src/common/bootstrap/bootstrap-database.spec.ts` (chuẩn hóa email/tên, từ chối mật khẩu yếu/mặc định, validateEnv production).
- E2E: `backend/test/bootstrap-db.e2e-spec.ts` (chạy bootstrap 2 lần, snapshot không đổi, không có dữ liệu mẫu, đăng nhập admin).
