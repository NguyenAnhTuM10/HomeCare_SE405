-- Sàn đồ cũ, kiểm lại sau khi sửa (docs/specs/resale.md mục 6.2, 8). Chỉ thêm cột có mặc định hoặc cho phép trống.
ALTER TABLE "resale_inspections"
  ADD COLUMN "recheck_results" JSONB,
  ADD COLUMN "recheck_photo_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "rechecked_at" TIMESTAMPTZ(3),
  ADD COLUMN "repair_quote_id" UUID,
  ADD COLUMN "repaired_items" TEXT[] DEFAULT ARRAY[]::TEXT[];
