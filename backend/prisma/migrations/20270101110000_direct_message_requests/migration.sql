-- Lời mời nhắn tin: người theo dõi được nhắn trước, bên kia chấp nhận hoặc từ chối.
-- Chỉ thêm cột cho phép null; cuộc đang có giữ nguyên nghĩa (không có lời mời).
ALTER TABLE "direct_threads"
  ADD COLUMN "requested_by" UUID,
  ADD COLUMN "requested_at" TIMESTAMPTZ(3),
  ADD COLUMN "declined_at" TIMESTAMPTZ(3);
