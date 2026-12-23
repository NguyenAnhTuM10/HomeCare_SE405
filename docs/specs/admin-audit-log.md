# Spec: Admin › Xem và lọc audit log (HC-69)

- Module: audit-log (chỉ đọc `audit_logs` trong shared kernel) · Gói TV1 · Vùng code: `backend/src/modules/audit-log`, `packages/shared`, `frontend/src/pages/admin`
- Liên quan: `backend/src/common/audit/audit.service.ts`, `docs/specs/luong-nghiep-vu.md` mục 7, `docs/specs/identity-login-lockout.md`
- Trạng thái: Đã triển khai

## 1. Mục tiêu

Admin xem được nhật ký kiểm toán của mọi thay đổi quan trọng, gồm cả lý do khóa tài khoản (`admin.user_locked` có `metadata.reason`) đang được ghi nhưng trước đây không xem được ở đâu. Nhật ký là append-only: chỉ có API đọc, không có API sửa/xóa.

## 2. API

`GET /api/v1/admin/audit-logs` — chỉ `ADMIN`. Thiếu token trả `401 UNAUTHENTICATED`, vai trò khác trả `403 FORBIDDEN`.

Query (schema `.strict()`, tham số lạ trả `400 VALIDATION_FAILED`):

| Tham số            | Kiểu                        | Ghi chú                                                           |
| ------------------ | --------------------------- | ----------------------------------------------------------------- |
| `action`           | chuỗi 1–100                 | Lọc đúng theo mã hành động, ví dụ `admin.user_locked`             |
| `actorId`          | UUID                        | Người thực hiện                                                   |
| `entityType`       | chuỗi 1–60                  | Ví dụ `user`, `booking`, `payment`                                |
| `entityId`         | chuỗi 1–100                 | Mã đối tượng                                                      |
| `from`, `to`       | ISO 8601 có độ lệch múi giờ | Khoảng `[from, to)`; nếu có cả hai thì `to > from`, sai trả `400` |
| `page`, `pageSize` | số nguyên                   | Mặc định 1 và 20; `pageSize` tối đa 100                           |

Phản hồi `200`:

```json
{
  "items": [
    {
      "id": "uuid",
      "actorId": "uuid",
      "actorRole": "ADMIN",
      "actorName": "Nguyễn Văn A",
      "action": "admin.user_locked",
      "entityType": "user",
      "entityId": "uuid",
      "ip": "127.0.0.1",
      "metadata": { "reason": "Lý do khóa", "loginLockCleared": false },
      "createdAt": "2026-12-22T03:00:00.000Z"
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "facets": { "actions": ["admin.user_locked"], "entityTypes": ["user"] }
}
```

- Sắp xếp mới nhất trước theo `createdAt` rồi `id`.
- `actorName` lấy qua `UserDirectoryService` (identity), không trả email/SĐT. `metadata` giữ lý do khóa và chi tiết thay đổi, nhưng che số điện thoại, email, tài khoản đăng nhập và địa chỉ (`redact-metadata.ts`). Bản ghi gốc trong DB không đổi.
- `facets` là danh sách hành động và loại đối tượng hiện có để dựng bộ lọc trên giao diện.

## 3. Màn hình admin

`/admin/audit-logs` (`AdminAuditLogsPage`) trong menu "Nhật ký kiểm toán":

- Bộ lọc: hành động (từ `facets`), loại đối tượng, mã đối tượng, khoảng thời gian `từ`/`đến`.
- Bảng: thời gian, người thực hiện (tên + vai trò), hành động, đối tượng, lý do/chi tiết (JSON).
- Bấm một dòng mở hộp thoại xem đầy đủ metadata, IP, người thực hiện.
- Phân trang giống các trang admin khác; dùng lại ngôn ngữ giao diện hiện có (Tailwind, lucide).

## 4. Kiểm thử

- Unit: `mapper/audit-log.mapper.spec.ts` kiểm giữ nguyên `metadata.reason` và trường thiếu.
- E2E: `backend/test/admin-audit-log.e2e-spec.ts` kiểm 401/403, query lạ 400, khoảng thời gian sai 400, khóa tài khoản thật qua API rồi đọc lại audit có `metadata.reason`, lọc theo hành động/đối tượng/thời gian và phân trang.
