-- HC-127: một mã chuyển khoản chỉ đóng được một khoản hoàn thủ công, kể cả khi hai admin bấm cùng lúc.
-- Chỉ áp cho mã do admin nhập (tiền tố manual:), không đụng mã hoàn cũ của cổng.
CREATE UNIQUE INDEX "refunds_manual_reference_key"
  ON "refunds" ("provider_refund_ref") WHERE "provider_refund_ref" LIKE 'manual:%';
