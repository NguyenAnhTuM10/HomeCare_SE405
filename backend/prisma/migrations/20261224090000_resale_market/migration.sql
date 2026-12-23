-- Spec §8: chỉ thêm địa bàn công khai và chỉ mục hỗ trợ lọc, phân trang.
ALTER TABLE "resale_listings"
  ADD COLUMN "ward" TEXT,
  ADD COLUMN "district" TEXT,
  ADD COLUMN "city" TEXT;

UPDATE "resale_listings" AS listing
SET "ward" = inspection."address_snapshot" ->> 'ward',
    "district" = inspection."address_snapshot" ->> 'district',
    "city" = inspection."address_snapshot" ->> 'city'
FROM "resale_inspections" AS inspection
WHERE listing."current_inspection_id" = inspection."id";

CREATE INDEX "resale_listings_status_published_at_id_idx"
  ON "resale_listings" ("status", "published_at" DESC, "id" DESC);
CREATE INDEX "resale_listings_status_district_idx"
  ON "resale_listings" ("status", "district");
