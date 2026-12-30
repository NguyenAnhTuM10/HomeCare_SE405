-- Bảng tin theo giỏ hàng, độ xem hết video và loại hàng của bài. Chỉ thêm cột, chỉ mục và giá trị enum
-- nên bản đang chạy vẫn dùng được.
ALTER TYPE "MarketSignalType" ADD VALUE 'FINISH';
-- Loại hàng của bài, server ghi lúc đăng; bài cũ để NULL.
ALTER TABLE "community_posts" ADD COLUMN "category" "ResaleCategory";
CREATE INDEX "community_posts_category_created_at_id_idx" ON "community_posts"("category", "created_at" DESC, "id" DESC);
-- Phần trăm video đã xem của người này trong ngày.
ALTER TABLE "community_views" ADD COLUMN "watched_percent" SMALLINT;
