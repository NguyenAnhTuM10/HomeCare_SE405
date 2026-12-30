-- Mã hóa đầu cuối tin nhắn riêng: bảng khóa công khai và cột phong bì mã hóa.
-- Chỉ thêm; tin cũ giữ cipher null và vẫn đọc được bằng body.
ALTER TABLE "direct_messages" ADD COLUMN "cipher" JSONB;

CREATE TABLE "direct_keys" (
  "user_id" UUID NOT NULL,
  "key_id" VARCHAR(16) NOT NULL,
  "public_key" VARCHAR(43) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "direct_keys_pkey" PRIMARY KEY ("user_id", "key_id")
);
