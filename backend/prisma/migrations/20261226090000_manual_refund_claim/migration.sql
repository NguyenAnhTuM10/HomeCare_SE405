-- HC-127: hoàn thủ công hai bước. Chỉ thêm cột cho phép trống nên bản đang chạy không bị ảnh hưởng.
ALTER TABLE "refunds"
  ADD COLUMN "gateway_requested_at" TIMESTAMPTZ(3),
  ADD COLUMN "manual_claimed_by" UUID,
  ADD COLUMN "manual_claimed_at" TIMESTAMPTZ(3);

-- Không để tình trạng biết giờ nhận mà không biết ai nhận, hoặc ngược lại.
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_manual_claim_check"
  CHECK (("manual_claimed_by" IS NULL) = ("manual_claimed_at" IS NULL));
