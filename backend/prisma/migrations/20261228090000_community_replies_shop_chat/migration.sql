-- Cộng đồng giống mạng xã hội hơn: thêm loại bài, tiêu đề, trả lời bình luận và gắn món vào bình luận.
-- Chỉ thêm cột và giá trị mới, bản đang chạy vẫn đọc ghi bình thường.
ALTER TYPE "CommunityTopic" ADD VALUE 'HOME_TOUR';
ALTER TYPE "CommunityTopic" ADD VALUE 'DAILY';

ALTER TABLE "community_posts" ADD COLUMN "title" VARCHAR(120);

ALTER TABLE "community_comments"
  ADD COLUMN "parent_id" UUID,
  ADD COLUMN "reply_to_id" UUID,
  ADD COLUMN "product_id" UUID,
  ADD COLUMN "listing_id" UUID;
ALTER TABLE "community_comments" ADD CONSTRAINT "community_comments_parent_id_fkey"
  FOREIGN KEY ("parent_id") REFERENCES "community_comments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "community_comments" ADD CONSTRAINT "community_comments_reply_to_id_fkey"
  FOREIGN KEY ("reply_to_id") REFERENCES "community_comments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "community_comments" ADD CONSTRAINT "community_comments_one_item"
  CHECK (num_nonnulls("product_id", "listing_id") <= 1);
CREATE INDEX "community_comments_parent_id_idx" ON "community_comments"("parent_id");

-- Khách nhắn với gian hàng: tách khỏi cuộc trò chuyện bạn bè của cùng hai người.
-- NULLS NOT DISTINCT để hai người vẫn chỉ có một cuộc trò chuyện bạn bè (shop_id null).
ALTER TABLE "direct_threads" ADD COLUMN "shop_id" UUID;
CREATE UNIQUE INDEX "direct_threads_user_a_user_b_shop_id_key"
  ON "direct_threads"("user_a", "user_b", "shop_id") NULLS NOT DISTINCT;
DROP INDEX "direct_threads_user_a_user_b_key";
