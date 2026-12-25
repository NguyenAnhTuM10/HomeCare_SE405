-- Shop hạ hoa hồng thì nội dung giới thiệu có từ trước còn hưởng mức cũ 30 ngày: lưu mức cũ và lúc hạ.
-- Chỉ thêm bảng và chỉ mục, bản đang chạy vẫn đọc ghi bình thường.
CREATE TABLE "shop_commission_cuts" (
  "id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "old_percent" INTEGER NOT NULL,
  "cut_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "shop_commission_cuts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "shop_commission_cuts_percent_check" CHECK ("old_percent" BETWEEN 1 AND 20)
);
ALTER TABLE "shop_commission_cuts" ADD CONSTRAINT "shop_commission_cuts_product_id_fkey"
  FOREIGN KEY ("product_id") REFERENCES "shop_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "shop_commission_cuts_product_id_cut_at_idx"
  ON "shop_commission_cuts"("product_id", "cut_at" DESC);

-- Một lượt bấm chỉ tính cho một đơn đã trả tiền.
CREATE INDEX "commissions_click_id_idx" ON "commissions"("click_id");
