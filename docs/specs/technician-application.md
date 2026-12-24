# Spec: Đăng ký và duyệt kỹ thuật viên

- Module: `technician` (tài khoản do `identity` tạo) · App: `(auth)/technician-apply` · Web admin: `/admin/technicians?tab=applications`
- Hợp đồng: `packages/shared/src/technician-application.ts` · Trạng thái: đợt 1, 24/12/2026

## 1. Luồng

1. Người muốn làm KTV gửi đơn từ màn đăng nhập: họ tên, SĐT, email, kỹ năng, khu vực, kinh nghiệm, chứng chỉ và giới thiệu bằng chữ.
2. Admin gọi xác minh, rồi **duyệt** hoặc **từ chối kèm lý do**.
3. Duyệt: hệ thống tạo tài khoản mã `TECH-xxx` với mật khẩu ngẫu nhiên không ai biết, và gửi email kèm mã. Người nộp bấm **Quên mật khẩu** bằng chính email đó để đặt mật khẩu.
4. Từ chối: gửi email kèm lý do; được nộp lại.

## 2. Quy tắc

1. Không thu mật khẩu, CCCD hay ảnh. Đặt mật khẩu qua email chứng minh người nộp sở hữu email đó.
2. Email hoặc SĐT đã có tài khoản, hoặc đang có đơn chờ: vẫn trả `{ received: true }` như nộp thành công và không tạo đơn, để không dò được ai đã có tài khoản (ACC-6 vẫn cấm dùng chung với tài khoản khách).
3. Kỹ năng kiểm định (`INSPECTION`) không tự chọn được; admin cấp sau khi duyệt.
4. `PENDING → APPROVED | REJECTED`, là hai trạng thái cuối. Duyệt nằm trong một transaction: cập nhật có điều kiện, tài khoản, hồ sơ KTV, audit, outbox.
5. Sự kiện outbox chỉ chứa mã đơn; worker đọc đơn rồi mới gửi email.

## 3. API (`/api/v1`)

| Method | Path                                         | Vai trò   | Lỗi                                                                          |
| ------ | -------------------------------------------- | --------- | ---------------------------------------------------------------------------- |
| POST   | `/technician-applications`                   | Công khai | `VALIDATION_FAILED`, `RATE_LIMITED` (5 đơn mỗi giờ mỗi IP)                   |
| GET    | `/admin/technician-applications`             | Admin     | `FORBIDDEN`                                                                  |
| POST   | `/admin/technician-applications/:id/approve` | Admin     | `NOT_FOUND`, `TECHNICIAN_APPLICATION_DECIDED`, `TECHNICIAN_IDENTIFIER_TAKEN` |
| POST   | `/admin/technician-applications/:id/reject`  | Admin     | `NOT_FOUND`, `TECHNICIAN_APPLICATION_DECIDED`                                |
