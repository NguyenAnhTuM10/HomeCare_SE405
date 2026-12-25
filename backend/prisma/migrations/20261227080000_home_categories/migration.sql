-- Chợ nhà cửa (docs/specs/market.md): thêm nhóm hàng. Tách riêng vì giá trị enum mới chưa dùng được trong cùng transaction.
ALTER TYPE "ResaleCategory" ADD VALUE 'AIRCON';
ALTER TYPE "ResaleCategory" ADD VALUE 'FURNITURE';
ALTER TYPE "ResaleCategory" ADD VALUE 'KITCHEN';
ALTER TYPE "ResaleCategory" ADD VALUE 'SMALL_ELECTRIC';
ALTER TYPE "ResaleCategory" ADD VALUE 'CLEANING';
ALTER TYPE "ResaleCategory" ADD VALUE 'DECOR';
