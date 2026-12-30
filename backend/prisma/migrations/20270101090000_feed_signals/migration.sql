-- Thêm loại tín hiệu cho bảng tin và Chợ. Chỉ thêm giá trị và nới điều kiện nên bản đang chạy vẫn dùng được.
ALTER TYPE "MarketSignalType" ADD VALUE 'SEARCH' BEFORE 'VIEW';
ALTER TYPE "MarketSignalType" ADD VALUE 'COMMENT' BEFORE 'CART';
ALTER TYPE "MarketSignalType" ADD VALUE 'HIDE';
ALTER TABLE "market_signals" ALTER COLUMN "category" DROP NOT NULL;
