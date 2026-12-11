# HC-72 · Ảnh báo cáo của kỹ thuật viên

1. Gọi `POST /api/v1/technician/jobs/:bookingId/report/photos` với `{ "phase": "before" }` hoặc `{ "phase": "after" }`. API trả `objectKey`, `uploadUrl` (đường dẫn tương đối dưới `/api/v1`) và `expiresAt` sau 5 phút.
2. Gọi `PUT` tại `uploadUrl` với cùng Bearer token và một trường multipart `photo`. Hỗ trợ JPEG, PNG và WebP tối đa 5 MiB và 24 megapixel, tính trên toàn bộ khung hình. API giải mã ảnh trước khi ghi MinIO. Ảnh hỏng trả `VALIDATION_FAILED`; ảnh ghi thành công trả 204. Nếu replica đang giải mã ảnh khác, API trả 429; client có thể dùng lại URL còn hạn.
3. Gửi hai key vào API báo cáo. Server kiểm tra đúng KTV, booking, phiên bản và giai đoạn trước/sau, rồi xác minh hai object qua `HEAD`. Ảnh thiếu trả `VALIDATION_FAILED`. Kho lưu trữ lỗi trả `DEPENDENCY_UNAVAILABLE`. Báo cáo, `WORK_DONE`, lịch sử, audit và outbox được ghi trong cùng transaction.

Chỉ KTV đang được giao booking `IN_PROGRESS` mới được cấp URL, tải ảnh và gửi báo cáo. Giải mã và PUT chạy ngoài transaction. API xác minh quyền, trạng thái và phiên bản trước và sau khi ghi ảnh. Object ghi trùng lúc booking đổi phiên bản vẫn thuộc phiên bản cũ và không được dùng trong báo cáo mới. API khóa booking khi ghi báo cáo. Chữ ký gắn với key và thời hạn. MinIO chỉ nhận lần ghi đầu tiên cho mỗi key.

Module khác có thể nhập `StorageModule` để dùng `StorageService.presignPut`, `putOnce` và `head`. Module gọi tự chịu trách nhiệm về phân quyền, namespace và điều kiện nghiệp vụ. Compose dùng Silo tương thích MinIO và tạo bucket riêng tư `homecare-photos` qua `minio-init`. Production bắt buộc khai báo `S3_ACCESS_KEY` và `S3_SECRET_KEY`. Stack lấy chúng từ biến triển khai `MINIO_ROOT_USER` và secret `MINIO_ROOT_PASSWORD`.

E2E dùng Postgres, Redis và MinIO thật. Chạy `pnpm infra:up` trước `pnpm test:e2e technician.e2e-spec.ts`. Màn hình chụp ảnh trên app thuộc HC-54.

Thay đổi `backend/src/infra/storage` cần hai reviewer.
