-- HC-63 (gói 3): khiếu nại của khách sau khi lịch COMPLETED, kèm lịch sử chuyển trạng thái.
-- Migration tương thích ngược (expand): chỉ thêm kiểu và bảng mới, không đụng bảng cũ.

-- CreateEnum
CREATE TYPE "DisputeKind" AS ENUM ('SERVICE_QUALITY', 'DAMAGE', 'WARRANTY_REDO', 'CASH_MISMATCH', 'OTHER');

-- CreateEnum
CREATE TYPE "DisputeStatus" AS ENUM ('OPEN', 'REVIEWING', 'RESOLVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "DisputeOutcome" AS ENUM ('REFUND', 'REDO', 'REJECTED', 'NO_ACTION');

-- CreateTable
CREATE TABLE "disputes" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "technician_id" UUID,
    "kind" "DisputeKind" NOT NULL,
    "description" TEXT NOT NULL,
    "photo_keys" TEXT[],
    "status" "DisputeStatus" NOT NULL DEFAULT 'OPEN',
    "outcome" "DisputeOutcome",
    "refund_amount" INTEGER,
    "resolution_note" TEXT,
    "payment_id" UUID,
    "assignee_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "resolved_at" TIMESTAMPTZ(3),

    CONSTRAINT "disputes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispute_history" (
    "id" UUID NOT NULL,
    "dispute_id" UUID NOT NULL,
    "from" "DisputeStatus",
    "to" "DisputeStatus" NOT NULL,
    "actor_id" UUID,
    "actor_role" "UserRole",
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dispute_history_pkey" PRIMARY KEY ("id")
);

-- payment_id unique: sự kiện tiền mặt lệch phát lại không tạo khiếu nại thứ hai (nhiều NULL vẫn hợp lệ).
-- CreateIndex
CREATE UNIQUE INDEX "disputes_payment_id_key" ON "disputes"("payment_id");

-- CreateIndex
CREATE INDEX "disputes_customer_id_created_at_idx" ON "disputes"("customer_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "disputes_status_created_at_idx" ON "disputes"("status", "created_at");

-- CreateIndex
CREATE INDEX "disputes_booking_id_idx" ON "disputes"("booking_id");

-- CreateIndex
CREATE INDEX "dispute_history_dispute_id_created_at_idx" ON "dispute_history"("dispute_id", "created_at");

-- AddForeignKey
ALTER TABLE "dispute_history" ADD CONSTRAINT "dispute_history_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "disputes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Mỗi booking tối đa MỘT khiếu nại đang mở (OPEN hoặc REVIEWING). Partial unique index nên khiếu nại đã
-- RESOLVED/REJECTED không chặn khiếu nại mới. DB ép luật này nên hai request đồng thời không thể cùng mở được
-- (Prisma schema không biểu diễn được mệnh đề WHERE, vì vậy phải viết tay ở đây).
CREATE UNIQUE INDEX "disputes_one_active_per_booking_idx" ON "disputes"("booking_id") WHERE "status" IN ('OPEN', 'REVIEWING');
