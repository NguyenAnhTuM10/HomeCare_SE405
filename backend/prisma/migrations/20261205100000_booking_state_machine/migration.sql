-- HC-18 (PR #36): đổi bảng trạng thái booking theo docs/specs/luong-nghiep-vu.md mục 4 và ADR-0009.
-- Không sửa migration init đã merge (quy tắc 7): thêm migration mới. Cả file nằm trong một transaction (BEGIN..COMMIT):
-- lỗi giữa chừng thì rollback hết, DB không bao giờ nằm ở trạng thái nửa cũ nửa mới.
BEGIN;
-- PostgreSQL không cho bỏ giá trị khỏi enum đang dùng, nên tạo kiểu enum MỚI rồi chuyển cột sang kiểu mới
-- (cách đổi enum an toàn), cuối cùng xóa kiểu cũ và đặt lại tên.
CREATE TYPE "BookingStatus_new" AS ENUM ('PENDING_DISPATCH', 'ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'WORK_DONE', 'COMPLETED', 'CANCELLED');
-- Phải bỏ DEFAULT cũ trước khi đổi kiểu cột (default cũ thuộc kiểu enum cũ); đặt lại ở bước sau.
ALTER TABLE "bookings" ALTER COLUMN "status" DROP DEFAULT;
-- Ánh xạ dữ liệu cũ khi đổi kiểu: PENDING_PAYMENT/CONFIRMED_CASH/PAID -> PENDING_DISPATCH (đã đặt, chờ điều phối);
-- EXPIRED -> CANCELLED (giao dịch hết hạn không còn là trạng thái riêng, ADR-0009); giá trị còn lại giữ nguyên.
ALTER TABLE "bookings" ALTER COLUMN "status" TYPE "BookingStatus_new" USING (CASE "status"::text WHEN 'PENDING_PAYMENT' THEN 'PENDING_DISPATCH' WHEN 'CONFIRMED_CASH' THEN 'PENDING_DISPATCH' WHEN 'PAID' THEN 'PENDING_DISPATCH' WHEN 'EXPIRED' THEN 'CANCELLED' ELSE "status"::text END)::"BookingStatus_new";
-- Lịch sử cũng phải ánh xạ cùng quy tắc (cột from và to) để không còn giá trị enum cũ nào.
ALTER TABLE "booking_status_history" ALTER COLUMN "from" TYPE "BookingStatus_new" USING (CASE "from"::text WHEN 'PENDING_PAYMENT' THEN 'PENDING_DISPATCH' WHEN 'CONFIRMED_CASH' THEN 'PENDING_DISPATCH' WHEN 'PAID' THEN 'PENDING_DISPATCH' WHEN 'EXPIRED' THEN 'CANCELLED' ELSE "from"::text END)::"BookingStatus_new", ALTER COLUMN "to" TYPE "BookingStatus_new" USING (CASE "to"::text WHEN 'PENDING_PAYMENT' THEN 'PENDING_DISPATCH' WHEN 'CONFIRMED_CASH' THEN 'PENDING_DISPATCH' WHEN 'PAID' THEN 'PENDING_DISPATCH' WHEN 'EXPIRED' THEN 'CANCELLED' ELSE "to"::text END)::"BookingStatus_new";
-- Không còn cột nào dùng kiểu cũ -> xóa, rồi đổi tên kiểu mới về BookingStatus để khớp schema Prisma.
DROP TYPE "BookingStatus";
ALTER TYPE "BookingStatus_new" RENAME TO "BookingStatus";
-- Đặt lại mặc định: booking mới vào thẳng hàng chờ điều phối (khách trả khi xong việc, không chờ thanh toán trước).
ALTER TABLE "bookings" ALTER COLUMN "status" SET DEFAULT 'PENDING_DISPATCH';
-- Ba enum mới: trạng thái thu tiền của booking, mã lý do hủy, loại actor (có SYSTEM; UserRole cũ không có).
CREATE TYPE "BookingPaymentStatus" AS ENUM ('UNPAID', 'PAID');
CREATE TYPE "CancelReasonCode" AS ENUM ('CUSTOMER_CHANGED_MIND', 'NO_TECHNICIAN', 'CUSTOMER_NO_SHOW', 'TECHNICIAN_UNAVAILABLE', 'ADMIN_ACTION', 'OTHER');
CREATE TYPE "BookingActorKind" AS ENUM ('CUSTOMER','TECHNICIAN','ADMIN','SYSTEM');
-- Cột mới trên bookings (có DEFAULT hoặc NULL nên bảng đã có dữ liệu vẫn thêm được, tương thích ngược). payment_method hết bắt buộc vì khách chọn cách trả khi xong việc.
ALTER TABLE "bookings" ADD COLUMN "payment_status" "BookingPaymentStatus" NOT NULL DEFAULT 'UNPAID', ADD COLUMN "cancel_reason_code" "CancelReasonCode", ADD COLUMN "preferred_technician_id" UUID, ADD COLUMN "device_id" UUID, ALTER COLUMN "payment_method" DROP NOT NULL;
-- actor_role đổi sang enum BookingActorKind (ép qua text vì UserRole và kiểu mới là hai enum khác nhau); thêm metadata JSONB.
ALTER TABLE "booking_status_history" ALTER COLUMN "actor_role" TYPE "BookingActorKind" USING "actor_role"::text::"BookingActorKind", ADD COLUMN "metadata" JSONB;
COMMIT;
