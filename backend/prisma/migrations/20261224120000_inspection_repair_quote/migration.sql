-- Spec resale §6.2: lưu thời điểm quyết định và thời điểm bỏ tiền sửa.
-- Cột tùy chọn để giữ tương thích với báo giá đã tồn tại.
ALTER TABLE "repair_quotes"
  ADD COLUMN "decided_at" TIMESTAMPTZ(3),
  ADD COLUMN "voided_at" TIMESTAMPTZ(3);
