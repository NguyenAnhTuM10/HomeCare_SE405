-- HC-50 (expand): tem QR thiết bị + gắn booking với thiết bị.
-- 1) Thiết bị: thêm model, serial, qr_token (ngẫu nhiên, không dùng id).
ALTER TABLE "devices" ADD COLUMN "model" TEXT;
ALTER TABLE "devices" ADD COLUMN "serial" TEXT;
ALTER TABLE "devices" ADD COLUMN "qr_token" TEXT;

-- Backfill token ngẫu nhiên cho thiết bị cũ (UUID v4, bỏ dấu gạch).
UPDATE "devices"
SET "qr_token" = replace(gen_random_uuid()::text, '-', '')
WHERE "qr_token" IS NULL;

ALTER TABLE "devices" ALTER COLUMN "qr_token" SET NOT NULL;
ALTER TABLE "devices" ALTER COLUMN "qr_token" SET DEFAULT replace(gen_random_uuid()::text, '-', '');
CREATE UNIQUE INDEX "devices_qr_token_key" ON "devices"("qr_token");

-- 2) Booking.device_id đã có từ HC-18; gỡ dữ liệu mồ côi rồi thêm khóa ngoại.
UPDATE "bookings" AS b
SET "device_id" = NULL
WHERE b."device_id" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "devices" AS d WHERE d."id" = b."device_id");

ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_device_id_fkey"
  FOREIGN KEY ("device_id") REFERENCES "devices"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
