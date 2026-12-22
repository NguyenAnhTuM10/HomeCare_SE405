# Spec: Admin quản lý kỹ thuật viên — HC-42

- Module: technician (gói 2, lớp admin) + identity (tài khoản) · Vùng code: `backend/src/modules/technician`, `backend/src/modules/identity`, `frontend/src/pages/admin/`, `packages/shared/src/technician.ts`
- Liên quan: HC-30, HC-77 (tạm ngưng nhận việc), HC-31, ACC-6/TEC-5 (`docs/specs/luong-nghiep-vu.md` mục 6)
- Trạng thái: Đã xong API + màn web admin (2026-12-22)

## 1. Mục tiêu

- Admin tạo tài khoản kỹ thuật viên với mã `TECH-xxx` tự sinh, kỹ năng và khu vực phục vụ.
- Admin xem và lọc được **hai trạng thái riêng**: khóa đăng nhập (`User.status`) và tạm ngưng nhận việc (`TechnicianProfile.dispatchSuspended`).
- Email/SĐT của KTV không được trùng với bất kỳ tài khoản nào khác, đặc biệt tài khoản khách (ACC-6).

## 2. Phạm vi

|                   |                                                                                                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Trong phạm vi** | Tạo KTV (`POST /admin/technicians`), sửa kỹ năng/khu vực/kinh nghiệm, danh sách có lọc trạng thái, màn web `/admin/technicians`, lọc trạng thái ở màn Người dùng |
| **Ngoài phạm vi** | Bật/tắt tạm ngưng nhận việc (do sổ cái nợ tự động, admin chỉ xem — TEC-5), đặt lại mật khẩu KTV, phân quyền dispatcher                                           |

## 3. API (`/api/v1`, vai trò ADMIN)

| Method | Path                     | Request (zod `.strict()`)                                                                                             | Response                    | Lỗi (`code`)                                             |
| ------ | ------------------------ | --------------------------------------------------------------------------------------------------------------------- | --------------------------- | -------------------------------------------------------- |
| GET    | `/admin/technicians`     | `adminTechniciansQuerySchema`: `status?` (ACTIVE/LOCKED), `dispatchSuspended?` (true/false), `q?`, `page`, `pageSize` | `Page<AdminTechnicianView>` | `FORBIDDEN`, `VALIDATION_FAILED`                         |
| POST   | `/admin/technicians`     | `createTechnicianSchema`: `fullName`, `email?`, `phone?`, `password`, `skills[]`, `serviceAreas[]`, `experienceYears` | `AdminTechnicianView` (201) | `TECHNICIAN_IDENTIFIER_TAKEN` (409), `VALIDATION_FAILED` |
| PATCH  | `/admin/technicians/:id` | `updateTechnicianSchema`: `skills[]`, `serviceAreas[]`, `experienceYears`, `reason`                                   | `AdminTechnicianView`       | `NOT_FOUND`, `VALIDATION_FAILED`                         |

- `technicianCode` do server sinh: `TECH-` + số kế tiếp của mã lớn nhất hiện có (tối thiểu 3 chữ số).
- `AdminTechnicianView` gồm `status`, `loginLocked` (khóa tạm 15 phút do nhập sai mật khẩu), `dispatchSuspended`, `isOnline`, `skills`, `serviceAreas`, `experienceYears`, `rating`, `completedJobs`, `lastLoginAt`, `createdAt`.
- Identity sở hữu `users`: `TechnicianAccountAdminService.createAccount(tx, ...)` tạo tài khoản trong transaction của technician. Module technician tạo `technician_profiles`, audit và outbox trong cùng transaction (quy tắc 1 & 5).
- Chống trùng: kiểm tra trong transaction + unique index; xung đột email/SĐT trả `409 TECHNICIAN_IDENTIFIER_TAKEN`. Hai request tạo cùng lúc trùng mã TECH thì thử lại tối đa 5 lần.

## 4. Màn web admin

- `/admin/technicians` (`frontend/src/pages/admin/AdminTechniciansPage.tsx`): nút **Tạo kỹ thuật viên** mở hộp thoại nhập họ tên, email/SĐT (tuỳ chọn), mật khẩu ban đầu, kỹ năng, khu vực, kinh nghiệm. Danh sách có tìm kiếm, lọc trạng thái đăng nhập, lọc tạm ngưng nhận việc; hiển thị badge Hoạt động/Đã khóa, Khóa tạm, Tạm ngưng nhận việc.
- `/admin/users` thêm bộ lọc trạng thái (Tất cả / Hoạt động / Đã khóa) dùng `status` của API sẵn có.
- Khóa/mở khóa đăng nhập vẫn dùng `PATCH /admin/users/:id/status` (HC-22) để thu hồi phiên ngay.

## 5. Kiểm thử

- Unit: `identity/technician-account-admin.service.spec.ts` (từ chối email trùng, sinh mã kế tiếp), `technician/service/admin-technician.service.spec.ts` (một transaction có audit + outbox, lọc theo tạm ngưng).
- E2E: `backend/test/admin-technicians.e2e-spec.ts` — thiếu token 401, sai vai trò 403, tạo thành công và đăng nhập bằng mã TECH, trùng email/SĐT khách 409, body thừa field 400, lọc trạng thái sau khi khóa, sửa năng lực.
