/** Dựng dữ liệu sản phẩm: bản người mua thấy, bản chủ shop quản lý, và thẻ món trên chợ. */
import type { MarketItemCard, MarketQuery } from '@homecare/shared';
import type { MarketEntry } from '../../../common/market/market-page';
import type { ShopVariant } from '../../../generated/prisma/client';
import type { CatalogRow, ProductRow } from '../repository/shop-product.repository';
import { shopPhotoPath } from './shop.mapper';

export const variantDto = ({ id, label, price, available, version }: ShopVariant) => ({
  id,
  label,
  price,
  available,
  version,
});

export function productDto(row: ProductRow) {
  const { id, title, category, brand, model, description } = row;
  const { commissionPercent, soldCount, ratingCount } = row;
  return {
    id,
    title,
    category,
    brand,
    model,
    description,
    commissionPercent,
    soldCount,
    ratingCount,
    rating: ratingCount ? row.ratingSum / ratingCount : null,
    photoPaths: row.photoKeys.map((key) => shopPhotoPath(row.shopId, key)!),
    variants: row.variants.map(variantDto),
  };
}

export function ownedProductDto(row: ProductRow) {
  return {
    ...productDto(row),
    photoKeys: row.photoKeys,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

export function marketEntry(
  row: CatalogRow,
  viewerId: string | null,
  sort: MarketQuery['sort'],
): MarketEntry {
  const ref = { kind: 'PRODUCT' as const, id: row.id };
  const card: MarketItemCard = {
    ref,
    availability: row.variants.some((variant) => variant.available > 0) ? 'AVAILABLE' : 'SOLD',
    title: row.title,
    category: row.category,
    price: row.priceMin,
    priceMax: row.priceMax,
    photoPath: shopPhotoPath(row.shopId, row.photoKeys[0] ?? null),
    badge: 'NEW',
    seller: { name: row.shop.name, shopId: row.shopId, publicId: null },
    district: row.shop.district,
    commissionPercent: row.commissionPercent,
    soldCount: row.soldCount,
    isMine: row.shop.ownerId === viewerId,
  };
  const value =
    sort === 'NEWEST'
      ? (row.publishedAt?.getTime() ?? 0)
      : sort === 'COMMISSION_DESC'
        ? row.commissionPercent
        : row.priceMin;
  return {
    ref,
    card,
    value,
    modelKey: row.modelKey,
    ownerId: row.shop.ownerId,
    commissionCuts: row.commissionCuts ?? [],
  };
}
