/** Dựng dữ liệu gian hàng trả ra ngoài: không bao giờ kèm id chủ shop hay khóa ảnh. */
import type { AdminShopPage } from '@homecare/shared';
import type { Prisma, Shop, ShopApplication } from '../../../generated/prisma/client';

type Pickup = { line: string; ward: string | null; district: string; city: string };
type Counted = { _count: { products: number } };

export const pickupOf = (value: Prisma.JsonValue) => value as Pickup;

export function pickupText(value: Prisma.JsonValue) {
  const { line, ward, district, city } = pickupOf(value);
  return [line, ward, district, city].filter(Boolean).join(', ');
}

export function shopPhotoPath(shopId: string, key: string | null) {
  return key ? `/shops/media/${shopId}/${key.split('/').at(-1)?.slice(0, -4)}` : null;
}

export function applicationDto(row: ShopApplication) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    categories: row.categories,
    pickupText: pickupText(row.pickup),
    status: row.status,
    rejectReason: row.rejectReason,
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
  };
}

export function shopDto(row: Shop & Counted, viewerId: string, ownerPublicId: string) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    logoPath: shopPhotoPath(row.id, row.logoKey),
    coverPath: shopPhotoPath(row.id, row.coverKey),
    district: row.district,
    rating: row.ratingCount ? row.ratingSum / row.ratingCount : null,
    ratingCount: row.ratingCount,
    soldCount: row.soldCount,
    productCount: row._count.products,
    ownerPublicId,
    isMine: row.ownerId === viewerId,
  };
}

type AdminRow = AdminShopPage['items'][number];

/** Bảng admin xem theo hồ sơ: hồ sơ đã duyệt thì kèm gian hàng của người đó. */
export function adminApplicationRow(
  row: ShopApplication,
  ownerName: string,
  shop?: Shop & Counted,
): AdminRow {
  return {
    applicationId: row.id,
    shopId: shop?.id ?? null,
    name: row.name,
    description: row.description,
    ownerName,
    pickupText: pickupText(row.pickup),
    categories: row.categories,
    status: row.status,
    reason: row.rejectReason,
    productCount: shop?._count.products ?? 0,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Bảng admin xem theo gian hàng: kèm hồ sơ đã duyệt để biết ngành hàng đăng ký. */
export function adminShopRow(
  row: Shop & Counted,
  ownerName: string,
  application?: ShopApplication,
): AdminRow {
  return {
    applicationId: application?.id ?? null,
    shopId: row.id,
    name: row.name,
    description: row.description,
    ownerName,
    pickupText: pickupText(row.pickup),
    categories: application?.categories ?? [],
    status: row.status,
    reason: row.suspendReason,
    productCount: row._count.products,
    createdAt: row.createdAt.toISOString(),
  };
}
