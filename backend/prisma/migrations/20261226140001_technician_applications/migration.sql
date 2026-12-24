-- Đơn đăng ký làm KTV (docs/specs/technician-application.md). Chỉ thêm bảng mới.
-- CreateEnum
CREATE TYPE "TechnicianApplicationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "technician_applications" (
    "id" UUID NOT NULL,
    "full_name" VARCHAR(100) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "skills" "ServiceDomain"[],
    "service_areas" TEXT[],
    "experience_years" INTEGER NOT NULL,
    "certificates" VARCHAR(500),
    "introduction" VARCHAR(500),
    "status" "TechnicianApplicationStatus" NOT NULL DEFAULT 'PENDING',
    "reject_reason" VARCHAR(300),
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "technician_id" UUID,
    "technician_code" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "technician_applications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "technician_applications_technician_id_key" ON "technician_applications"("technician_id");

-- CreateIndex
CREATE INDEX "technician_applications_status_created_at_id_idx" ON "technician_applications"("status", "created_at" DESC, "id" DESC);

-- Mỗi email và mỗi số điện thoại chỉ có một đơn đang chờ; bị từ chối rồi thì nộp lại được.
CREATE UNIQUE INDEX "technician_applications_pending_email_key" ON "technician_applications"("email") WHERE "status" = 'PENDING';
CREATE UNIQUE INDEX "technician_applications_pending_phone_key" ON "technician_applications"("phone") WHERE "status" = 'PENDING';
