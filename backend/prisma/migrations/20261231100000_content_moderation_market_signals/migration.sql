-- Kiểm duyệt nội dung Cộng đồng và tín hiệu gợi ý của Chợ. Chỉ thêm cột có mặc định và bảng mới,
-- nên bản đang chạy vẫn đọc ghi được trong lúc triển khai.

-- Bài viết: lý do bộ lọc nghi ngờ và lúc admin quyết định gần nhất.
ALTER TABLE "community_posts" ADD COLUMN     "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "reviewed_at" TIMESTAMPTZ(3);
CREATE INDEX "community_posts_hidden_at_idx" ON "community_posts"("hidden_at");

-- Bình luận: thêm phần ẩn và chờ duyệt, giống bài viết.
ALTER TABLE "community_comments" ADD COLUMN     "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "hidden_at" TIMESTAMPTZ(3),
ADD COLUMN     "hidden_by" UUID,
ADD COLUMN     "hidden_reason" VARCHAR(300),
ADD COLUMN     "reviewed_at" TIMESTAMPTZ(3);
CREATE INDEX "community_comments_hidden_at_idx" ON "community_comments"("hidden_at");

-- Khóa duy nhất chặn một người báo cáo nhiều lần để ép ẩn bình luận.
CREATE TABLE "community_comment_reports" (
    "id" UUID NOT NULL,
    "comment_id" UUID NOT NULL,
    "reporter_id" UUID NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "resolved_at" TIMESTAMPTZ(3),
    "resolved_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "community_comment_reports_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "community_comment_reports_resolved_at_created_at_idx" ON "community_comment_reports"("resolved_at", "created_at" DESC);
CREATE UNIQUE INDEX "community_comment_reports_comment_id_reporter_id_key" ON "community_comment_reports"("comment_id", "reporter_id");
ALTER TABLE "community_comment_reports" ADD CONSTRAINT "community_comment_reports_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "community_comments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Chợ: ai quan tâm món nào, bằng cách nào.
CREATE TYPE "MarketSignalType" AS ENUM ('VIEW', 'LIKE', 'CART', 'PURCHASE');
CREATE TABLE "market_signals" (
    "user_id" UUID NOT NULL,
    "type" "MarketSignalType" NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "item_id" UUID NOT NULL,
    "category" "ResaleCategory" NOT NULL,
    "price" INTEGER NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "last_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "market_signals_pkey" PRIMARY KEY ("user_id","type","kind","item_id")
);
CREATE INDEX "market_signals_user_id_last_at_idx" ON "market_signals"("user_id", "last_at" DESC);
