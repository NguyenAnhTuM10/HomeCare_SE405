-- CreateEnum
CREATE TYPE "CatalogSettingKey" AS ENUM ('PLATFORM_FEE', 'REPAIR_DIAGNOSTIC_FEE', 'REPAIR_WARRANTY_RATE_BP', 'REPAIR_WARRANTY_DAYS');

-- AlterTable
ALTER TABLE "services" ADD COLUMN     "demand_label" TEXT,
ADD COLUMN     "included_areas" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "response_label" TEXT,
ADD COLUMN     "sort_order" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "subtitle" TEXT NOT NULL DEFAULT '';

-- CreateTable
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
CREATE TABLE "repair_rooms" (
    "id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "repair_rooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog_settings" (
    "key" "CatalogSettingKey" NOT NULL,
    "value" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "catalog_settings_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "repair_urgencies_code_key" ON "repair_urgencies"("code");

-- CreateIndex
CREATE UNIQUE INDEX "repair_rooms_label_key" ON "repair_rooms"("label");
