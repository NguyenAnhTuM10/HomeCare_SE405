-- HC-128: mở rộng cho worker đối soát và trang quản trị, giữ nguyên giao dịch cũ.
-- NULL đánh dấu lượt chưa hỏi cổng, không cần cập nhật dữ liệu lịch sử.
ALTER TABLE "payments" ADD COLUMN "last_queried_at" TIMESTAMPTZ(3);
ALTER TABLE "technician_top_ups" ADD COLUMN "last_queried_at" TIMESTAMPTZ(3);

CREATE TABLE "payment_mismatches" (
  "id" UUID PRIMARY KEY,
  "kind" TEXT NOT NULL,
  "target_type" TEXT NOT NULL,
  "target_id" UUID NOT NULL,
  "expected_amount" INTEGER NOT NULL,
  "received_amount" DECIMAL(12,2) NOT NULL,
  "provider" TEXT NOT NULL,
  "provider_transaction_no" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- PAY-7: các đường xác nhận cùng giao dịch chỉ ghi nhận một lần cho từng loại sai lệch.
CREATE UNIQUE INDEX "payment_mismatches_dedup"
  ON "payment_mismatches" ("kind", "target_type", "target_id", "provider_transaction_no");
CREATE INDEX "payment_mismatches_created_at_id_idx" ON "payment_mismatches" ("created_at", "id");
