-- Lần đầu bài hiện với mọi người, để báo người theo dõi đúng một lần.
ALTER TABLE "community_posts" ADD COLUMN "published_at" TIMESTAMPTZ(3);

-- Bài cũ đang hiện, hoặc từng hiện rồi bị admin ẩn, coi như đã công khai: hiện lại không báo lần nữa.
-- Chỉ bài hệ thống giữ chờ duyệt (hidden_by trống) là chưa ai từng thấy.
UPDATE "community_posts" AS p SET "published_at" = p."created_at"
WHERE p."deleted_at" IS NULL AND (p."hidden_at" IS NULL OR p."hidden_by" IS NOT NULL)
  AND (p."video_id" IS NULL
    OR EXISTS (SELECT 1 FROM "community_videos" v WHERE v."id" = p."video_id" AND v."status" = 'READY'));
