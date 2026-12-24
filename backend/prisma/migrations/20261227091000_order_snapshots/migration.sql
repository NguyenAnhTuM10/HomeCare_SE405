-- Chụp thông tin công khai để đơn không đổi khi ẩn hàng hoặc đổi tên.
ALTER TABLE "carts" ADD COLUMN "version" INTEGER;
ALTER TABLE "seller_orders" ADD COLUMN "seller_snapshot" JSONB;
ALTER TABLE "order_items" ADD COLUMN "photo_path" TEXT;
