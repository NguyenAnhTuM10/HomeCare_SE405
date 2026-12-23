-- Sàn đồ cũ, báo cáo tin và quản trị (docs/specs/resale.md mục 5, 6.6, 8). Chỉ thêm bảng và cột có mặc định.
CREATE TYPE "ResaleReportReason" AS ENUM ('NOT_AS_REPORTED', 'FRAUD', 'DUPLICATE', 'ALREADY_SOLD', 'UNREACHABLE');
CREATE TYPE "ResaleReportStatus" AS ENUM ('OPEN', 'DISMISSED', 'ACTIONED');

ALTER TABLE "resale_listings"
  ADD COLUMN "suspended" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "suspend_reason" TEXT;

CREATE TABLE "resale_reports" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "inspection_id" UUID,
    "reporter_id" UUID NOT NULL,
    "reason" "ResaleReportReason" NOT NULL,
    "description" VARCHAR(1000) NOT NULL,
    "photo_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "ResaleReportStatus" NOT NULL DEFAULT 'OPEN',
    "resolved_by" UUID,
    "resolution" TEXT,
    "resolved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "resale_reports_pkey" PRIMARY KEY ("id"),
    -- Spec §6.6: nói máy không đúng phiếu thì phải có ảnh.
    CONSTRAINT "resale_reports_photo_required" CHECK ("reason" <> 'NOT_AS_REPORTED' OR cardinality("photo_keys") > 0)
);

CREATE TABLE "resale_user_blocks" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "blocked_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lifted_at" TIMESTAMPTZ(3),
    CONSTRAINT "resale_user_blocks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "resale_reports_listing_id_reporter_id_key" ON "resale_reports"("listing_id", "reporter_id");
CREATE INDEX "resale_reports_status_created_at_id_idx" ON "resale_reports"("status", "created_at" DESC, "id" DESC);
CREATE INDEX "resale_user_blocks_user_id_idx" ON "resale_user_blocks"("user_id");
-- Mỗi người chỉ có một khóa đang hiệu lực; mở khóa rồi khóa lại thì thêm dòng mới để giữ lịch sử.
CREATE UNIQUE INDEX "resale_user_blocks_one_active" ON "resale_user_blocks"("user_id") WHERE "lifted_at" IS NULL;

ALTER TABLE "resale_reports" ADD CONSTRAINT "resale_reports_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "resale_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
