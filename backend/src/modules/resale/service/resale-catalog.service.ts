/** Layer đọc danh mục đồ cũ theo điều kiện công khai chung của resale. */
import { Injectable } from '@nestjs/common';
import { isInspectedCategory, type MarketQuery } from '@homecare/shared';
import {
  boundary,
  direction,
  type MarketEntry,
  type MarketKey,
  type ModelMatch,
  type MarketSource,
} from '../../../common/market/market-page';
import { modelKey } from '../../../common/market/model-key';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type { Prisma, ResaleListing } from '../../../generated/prisma/client';
import { photoIdOf } from '../mapper/resale.mapper';
import { marketVisibility } from '../repository/resale.repository';

const kind = 'LISTING' as const;
const commission = 1;

@Injectable()
export class ResaleCatalogService implements MarketSource {
  readonly kind = 'LISTING';

  constructor(private readonly db: PrismaService) {}

  async cards(ids: string[], viewerId: string | null) {
    if (!ids.length) return [];
    const now = new Date();
    const rows = await this.db.resaleListing.findMany({
      where: { ...marketVisibility(now, undefined, true), id: { in: ids } },
    });
    return this.entries(rows, viewerId, 'NEWEST', now);
  }

  async search(
    query: MarketQuery,
    cursor: MarketKey | null,
    viewerId: string | null,
    sellerId?: string,
  ) {
    const now = new Date();
    const { sort, limit, q, district, category, minPrice, maxPrice } = query;
    const column =
      sort === 'NEWEST' ? 'publishedAt' : sort === 'COMMISSION_DESC' ? 'id' : 'askingPrice';
    const next = cursor ? after(sort, cursor) : {};
    if (!next) return [];
    const rows = await this.db.resaleListing.findMany({
      where: {
        category,
        district,
        sellerId,
        soldAt: null,
        AND: [
          marketVisibility(now),
          next,
          { askingPrice: { gte: minPrice, lte: maxPrice } },
          q
            ? {
                OR: ['title', 'brand', 'model'].map((key) => ({
                  [key]: { contains: q, mode: 'insensitive' },
                })),
              }
            : {},
        ],
      },
      orderBy: column === 'id' ? [{ id: 'desc' }] : [{ [column]: direction(sort) }, { id: 'desc' }],
      take: limit + 1,
    });
    return this.entries(rows, viewerId, sort, now);
  }

  async sameModel(match: ModelMatch, viewerId: string | null) {
    const now = new Date();
    const where: Prisma.ResaleListingWhereInput = {
      ...marketVisibility(now),
      category: match.category,
      id: { not: match.exclude },
      soldAt: null,
      AND: [{ OR: [{ heldUntil: null }, { heldUntil: { lte: now } }] }],
    };
    const orderBy = [{ askingPrice: 'asc' as const }, { id: 'desc' as const }];
    const [rows, legacy] = await Promise.all([
      this.db.resaleListing.findMany({
        where: { ...where, modelKey: match.modelKey },
        orderBy,
        take: 11,
      }),
      // Tin có từ trước khi schema lưu khóa model vẫn ghép được.
      this.db.resaleListing.findMany({
        where: { ...where, modelKey: null, brand: { not: '' }, model: { not: '' } },
        orderBy,
      }),
    ]);
    const entries = [
      ...rows,
      ...legacy.filter((row) => modelKey(row.brand, row.model) === match.modelKey),
    ]
      .sort((a, b) => a.askingPrice! - b.askingPrice! || b.id.localeCompare(a.id))
      .slice(0, 11);
    return this.entries(entries, viewerId, 'PRICE_ASC', now);
  }

  private entries(
    rows: ResaleListing[],
    viewerId: string | null,
    sort: MarketQuery['sort'],
    now: Date,
  ): MarketEntry[] {
    return rows.map((row) => {
      const ref = { kind, id: row.id };
      const photo = row.photoKeys[0];
      const value =
        sort === 'NEWEST'
          ? row.publishedAt!.getTime()
          : sort === 'COMMISSION_DESC'
            ? commission
            : row.askingPrice!;
      return {
        ref,
        value,
        ownerId: row.sellerId,
        modelKey: row.modelKey ?? modelKey(row.brand, row.model),
        card: {
          ref,
          availability: row.soldAt
            ? 'SOLD'
            : row.heldUntil && row.heldUntil > now
              ? 'HELD'
              : 'AVAILABLE',
          title: row.title ?? [row.brand, row.model].join(' '),
          category: row.category,
          price: row.askingPrice,
          priceMax: null,
          photoPath: photo ? `/resale/media/listing/${row.id}/${photoIdOf(photo)}` : null,
          badge: isInspectedCategory(row.category) ? 'INSPECTED' : 'SELF_DECLARED',
          // Module market điền tên tự đặt và publicId; ở đây không trả họ tên thật.
          seller: null,
          district: row.district,
          commissionPercent: commission,
          soldCount: row.soldAt ? 1 : 0,
          isMine: row.sellerId === viewerId,
        },
      };
    });
  }
}

function after(
  sort: MarketQuery['sort'],
  cursor: MarketKey,
): Prisma.ResaleListingWhereInput | null {
  const { comparison, includeTie, tieId } = boundary(sort, kind, cursor);
  const id = tieId ? { lt: tieId } : undefined;
  if (sort === 'COMMISSION_DESC') {
    if (commission < cursor.value) return {};
    return commission === cursor.value && includeTie ? { id } : null;
  }
  const column = sort === 'NEWEST' ? 'publishedAt' : 'askingPrice';
  const value = column === 'publishedAt' ? new Date(cursor.value) : cursor.value;
  return {
    OR: [{ [column]: { [comparison]: value } }, ...(includeTie ? [{ [column]: value, id }] : [])],
  };
}
