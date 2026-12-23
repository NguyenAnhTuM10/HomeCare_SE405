-- HC-70: khóa idempotent cho nhắc bảo trì tự động theo chu kỳ (nullable với nhắc khách tự tạo).
ALTER TABLE "maintenance_reminders" ADD COLUMN "source_key" TEXT;

CREATE UNIQUE INDEX "maintenance_reminders_source_key_key" ON "maintenance_reminders"("source_key");
