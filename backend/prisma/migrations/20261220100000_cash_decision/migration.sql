/**
 * Migration PAY-6/HC-63: lưu kết luận tiền mặt cho Payments và Support.
 * Prisma Migrate áp dụng trước khi API mới đọc cột.
 */
ALTER TYPE "DisputeOutcome" ADD VALUE 'CASH_PAID';
ALTER TYPE "DisputeOutcome" ADD VALUE 'CASH_UNPAID';
CREATE TYPE "CashDecision" AS ENUM ('PAID', 'UNPAID');
ALTER TABLE "payments" ADD COLUMN "cash_decision" "CashDecision";

-- Mở lại đường thanh toán cho khoản cũ có khiếu nại đã đóng. Xét theo lịch vì khoản lệch có thể đã bị
-- gộp vào khiếu nại khác (không có payment_id); lịch còn khiếu nại mở thì để admin kết luận.
UPDATE "payments" AS p
SET "cash_decision" = 'UNPAID'
WHERE p."method" = 'CASH' AND p."status" = 'FAILED'
  AND EXISTS (
    SELECT 1 FROM "disputes" AS d
    WHERE d."booking_id" = p."booking_id" AND d."status" IN ('RESOLVED', 'REJECTED')
      AND d."resolved_at" >= p."created_at"
  )
  AND NOT EXISTS (
    SELECT 1 FROM "disputes" AS d
    WHERE d."booking_id" = p."booking_id" AND d."status" IN ('OPEN', 'REVIEWING')
  );
