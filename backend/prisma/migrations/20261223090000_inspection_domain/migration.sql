-- Migration mở rộng enum cho catalog và booking theo spec resale §6.1, §6.4.
-- Chỉ khai báo giá trị để dữ liệu sử dụng enum mới sau khi migration commit.
ALTER TYPE "ServiceDomain" ADD VALUE 'INSPECTION';
ALTER TYPE "CatalogSettingKey" ADD VALUE 'RESALE_LISTING_FEE';
