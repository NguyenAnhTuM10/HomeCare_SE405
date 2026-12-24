/** Layer đọc danh mục shop cho chợ: lọc, dựng thẻ và tìm theo model. */
import { Injectable } from '@nestjs/common';
import type { MarketItemCard, MarketQuery } from '@homecare/shared';
import {
  boundary,
  direction,
  type MarketEntry,
  type MarketKey,
  type ModelMatch,
  type MarketSource,
} from '../../../common/market/market-page';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';
import { shopPhotoPath } from './shop-photo.service';

const include = { shop: true, variants: { select: { available: true } } } as const;
type CatalogRow = Prisma.ShopProductGetPayload<{ include: typeof include }>;
const visibility = { status: 'ACTIVE', shop: { status: 'ACTIVE' } } as const;
const kind = 'PRODUCT' as const;

export type ShopContact = {
  id: string;
  name: string;
  logoPath: string | null;
  ownerId: string;
  isOpen: boolean;
};

@Injectable()
export class ShopCatalogService implements MarketSource {
  readonly kind = 'PRODUCT';

  constructor(private readonly db: PrismaService) {}

  async cards(ids: string[], viewerId: string | null) {
    if (!ids.length) return [];
    const rows = await this.db.shopProduct.findMany({
      where: { ...visibility, id: { in: ids } },
      include,
    });
    return rows.map((row) => entry(row, viewerId, 'NEWEST'));
  }

  /** Tên, logo và chủ của các gian hàng, để khung nhắn tin hiện đúng tên shop. */
  async contacts(shopIds: string[]) {
    if (!shopIds.length) return new Map<string, ShopContact>();
    const rows = await this.db.shop.findMany({ where: { id: { in: shopIds } } });
    return new Map(
      rows.map((row): [string, ShopContact] => [
        row.id,
        {
          id: row.id,
          name: row.name,
          logoPath: shopPhotoPath(row.id, row.logoKey),
          ownerId: row.ownerId,
          isOpen: row.status === 'ACTIVE',
        },
      ]),
    );
  }

  /** Gian hàng đang hoạt động của một người, để trang cá nhân dẫn sang. */
  async activeShopId(ownerId: string): Promise<string | null> {
    const shop = await this.db.shop.findUnique({
      where: { ownerId, status: 'ACTIVE' },
      select: { id: true },
    });
    return shop?.id ?? null;
  }

  async search(
    query: MarketQuery,
    cursor: MarketKey | null,
    viewerId: string | null,
    ownerId?: string,
  ) {
    const { sort, limit, q, district, category, minPrice, maxPrice, affiliateOnly } = query;
    const column =
      sort === 'NEWEST'
        ? 'publishedAt'
        : sort === 'COMMISSION_DESC'
          ? 'commissionPercent'
          : 'priceMin';
    const where: Prisma.ShopProductWhereInput = {
      ...visibility,
      publishedAt: { not: null },
      shop: { status: 'ACTIVE', district, ownerId },
      category,
      priceMin: { gte: minPrice, lte: maxPrice },
      commissionPercent: affiliateOnly ? { gt: 0 } : undefined,
      AND: [
        q
          ? {
              OR: ['title', 'brand', 'model'].map((key) => ({
                [key]: { contains: q, mode: 'insensitive' },
              })),
            }
          : {},
        ...(cursor ? [after(column, sort, cursor)] : []),
      ],
    };
    const rows = await this.db.shopProduct.findMany({
      where,
      include,
      take: limit + 1,
      orderBy: [{ [column]: direction(sort) }, { id: 'desc' }],
    });
    return rows.map((row) => entry(row, viewerId, sort));
  }

  async sameModel({ category, modelKey, exclude }: ModelMatch, viewerId: string | null) {
    const rows = await this.db.shopProduct.findMany({
      where: {
        ...visibility,
        category,
        modelKey,
        id: { not: exclude },
        variants: { some: { available: { gt: 0 } } },
      },
      orderBy: [{ priceMin: 'asc' }, { id: 'desc' }],
      take: 11,
      include,
    });
    return rows.map((row) => entry(row, viewerId, 'PRICE_ASC'));
  }
}

function after(
  column: 'publishedAt' | 'priceMin' | 'commissionPercent',
  sort: MarketQuery['sort'],
  cursor: MarketKey,
): Prisma.ShopProductWhereInput {
  const { comparison, includeTie, tieId } = boundary(sort, kind, cursor);
  const value = column === 'publishedAt' ? new Date(cursor.value) : cursor.value;
  return {
    OR: [
      { [column]: { [comparison]: value } },
      ...(includeTie ? [{ [column]: value, id: tieId ? { lt: tieId } : undefined }] : []),
    ],
  };
}

function entry(row: CatalogRow, viewerId: string | null, sort: MarketQuery['sort']): MarketEntry {
  const ref = { kind, id: row.id };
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
  return { ref, card, value, modelKey: row.modelKey, ownerId: row.shop.ownerId };
}
