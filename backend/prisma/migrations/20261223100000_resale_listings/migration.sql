-- Layer dữ liệu resale (spec §8): thêm bảng riêng để giữ hồ sơ và từng lượt kiểm định.
-- Partial index giữ ràng buộc chống trùng máy cho cả các giao dịch đồng thời (§6.7).
CREATE TYPE "ResaleCategory" AS ENUM ('WASHER', 'FRIDGE');
CREATE TYPE "ResaleListingStatus" AS ENUM ('DRAFT', 'INSPECTING', 'READY', 'BLOCKED', 'PUBLISHED', 'HIDDEN');
CREATE TYPE "ResaleHiddenReason" AS ENUM ('SOLD', 'PAUSED', 'EXPIRED', 'BLOCKED');
CREATE TYPE "InspectionGrade" AS ENUM ('GOOD', 'FAIR', 'FAILED', 'INCONCLUSIVE');

CREATE TABLE "resale_listings" (
    "id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "category" "ResaleCategory" NOT NULL,
    "brand" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "purchase_year" INTEGER,
    "warranty_until" DATE,
    "has_invoice" BOOLEAN NOT NULL,
    "warranty_verified" BOOLEAN NOT NULL DEFAULT false,
    "invoice_verified" BOOLEAN NOT NULL DEFAULT false,
    "photo_keys" TEXT[],
    "asking_price" INTEGER,
    "published_at" TIMESTAMPTZ(3),
    "status" "ResaleListingStatus" NOT NULL DEFAULT 'DRAFT',
    "hidden_reason" "ResaleHiddenReason",
    "current_inspection_id" UUID,
    "serial_key" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "resale_listings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "resale_inspections" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "technician_id" UUID,
    "item_snapshot" JSONB NOT NULL,
    "address_snapshot" JSONB NOT NULL,
    "checklist_template_id" UUID NOT NULL,
    "results" JSONB,
    "serial" TEXT,
    "label_photo_key" TEXT,
    "grade" "InspectionGrade",
    "listing_fee" INTEGER NOT NULL DEFAULT 0,
    "submitted_at" TIMESTAMPTZ(3),
    "issued_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),
    "invalidated_at" TIMESTAMPTZ(3),
    "dispute_id" UUID,
    "dispute_open" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "resale_inspections_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "resale_listing_history" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "from" "ResaleListingStatus",
    "to" "ResaleListingStatus" NOT NULL,
    "actor_id" UUID,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "resale_listing_history_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "resale_listings_current_inspection_id_key" ON "resale_listings"("current_inspection_id");
CREATE INDEX "resale_listings_seller_id_created_at_id_idx" ON "resale_listings"("seller_id", "created_at" DESC, "id" DESC);
CREATE UNIQUE INDEX "resale_inspections_booking_id_key" ON "resale_inspections"("booking_id");
CREATE INDEX "resale_inspections_listing_id_idx" ON "resale_inspections"("listing_id");
CREATE INDEX "resale_listing_history_listing_id_created_at_idx" ON "resale_listing_history"("listing_id", "created_at");
CREATE UNIQUE INDEX "resale_listings_published_serial_key"
  ON "resale_listings" ("category", "serial_key") WHERE "status" = 'PUBLISHED';

ALTER TABLE "resale_listings" ADD CONSTRAINT "resale_listings_current_inspection_id_fkey"
  FOREIGN KEY ("current_inspection_id") REFERENCES "resale_inspections"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "resale_inspections" ADD CONSTRAINT "resale_inspections_listing_id_fkey"
  FOREIGN KEY ("listing_id") REFERENCES "resale_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "resale_listing_history" ADD CONSTRAINT "resale_listing_history_listing_id_fkey"
  FOREIGN KEY ("listing_id") REFERENCES "resale_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
