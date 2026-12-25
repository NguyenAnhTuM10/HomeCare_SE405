-- Mô tả tự do của người bán. Cột cho phép trống nên bản đang chạy không bị ảnh hưởng.
ALTER TABLE "resale_listings" ADD COLUMN "description" TEXT;
