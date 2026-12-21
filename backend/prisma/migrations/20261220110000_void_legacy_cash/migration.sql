/**
 * Migration dữ liệu HC-105: hủy lượt tiền mặt theo luồng xác nhận cũ.
 * Prisma chạy khi triển khai PAY-6 để các lịch đó có thể thu lại.
 */
UPDATE "payments"
SET "status" = 'CANCELLED', "updated_at" = CURRENT_TIMESTAMP
WHERE "method" = 'CASH' AND "status" IN ('PENDING', 'FAILED');
