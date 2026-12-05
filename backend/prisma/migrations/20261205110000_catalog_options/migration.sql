-- HC-17 (PR #37): mở rộng catalog theo kiểu expand (chỉ thêm, không xóa/sửa cột cũ) nên tương thích ngược.
-- Thêm: cột trình bày cho services, ba bảng mới (mức khẩn cấp, phòng, cấu hình giá).

-- CreateEnum
-- Khóa cấu hình hợp lệ; dùng enum để DB từ chối khóa sai chính tả.
CREATE TYPE "CatalogSettingKey" AS ENUM ('PLATFORM_FEE', 'REPAIR_DIAGNOSTIC_FEE', 'REPAIR_WARRANTY_RATE_BP', 'REPAIR_WARRANTY_DAYS');

-- AlterTable
-- Cột mới của services đều có DEFAULT hoặc cho NULL, nên các dòng cũ vẫn hợp lệ mà không cần backfill.
ALTER TABLE "services" ADD COLUMN     "demand_label" TEXT,
ADD COLUMN     "included_areas" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "response_label" TEXT,
ADD COLUMN     "sort_order" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "subtitle" TEXT NOT NULL DEFAULT '';

-- CreateTable
-- Mức phụ phí khẩn cấp của sửa chữa (tiêu chuẩn / ưu tiên / khẩn cấp); fee là VND nguyên.
CREATE TABLE "repair_urgencies" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "fee" INTEGER NOT NULL,
    "eta_label" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "repair_urgencies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- Danh sách phòng để khách chọn khi mô tả việc sửa.
CREATE TABLE "repair_rooms" (
    "id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "repair_rooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- Cấu hình giá dạng khóa-giá trị (phí F, phí kiểm tra, tỷ lệ bảo hành bp, số ngày bảo hành).
CREATE TABLE "catalog_settings" (
    "key" "CatalogSettingKey" NOT NULL,
    "value" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "catalog_settings_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
-- `code` duy nhất để seed dùng upsert theo code (chạy lại không nhân đôi).
CREATE UNIQUE INDEX "repair_urgencies_code_key" ON "repair_urgencies"("code");

-- CreateIndex
-- `label` duy nhất vì phòng không có code; seed upsert theo label.
CREATE UNIQUE INDEX "repair_rooms_label_key" ON "repair_rooms"("label");
