/** Repository đọc tin đồ cũ cho chợ chung. Mọi truy vấn đi qua `marketVisibility` để tin ẩn, bị khóa không lọt ra. */
import { Injectable } from '@nestjs/common';
import type { MarketQuery } from '@homecare/shared';
import {
  boundary,
  direction,
  type MarketKey,
  type ModelMatch,
} from '../../../common/market/market-page';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';
import { USED_COMMISSION_PERCENT } from '../../../common/market/commission';
import { marketVisibility } from './resale.repository';

const SAME_MODEL_MAX = 11;
const cheapestFirst = [
  { askingPrice: 'asc' },
  { id: 'desc' },
] satisfies Prisma.ResaleListingOrderByWithRelationInput[];

@Injectable()
export class ResaleCatalogRepository {
  constructor(private readonly db: PrismaService) {}

  findVisible(ids: string[], now: Date) {
    return this.db.resaleListing.findMany({
      where: { ...marketVisibility(now, undefined, true), id: { in: ids } },
    });
  }

  async search(query: MarketQuery, cursor: MarketKey | null, now: Date, sellerId?: string) {
    const { sort, limit, q, district, category, minPrice, maxPrice } = query;
    const next = cursor ? after(sort, cursor) : {};
    if (!next) return [];
    // Mọi tin đồ cũ cùng một mức hoa hồng nên xếp theo hoa hồng chỉ còn là xếp theo id.
    const column = sort === 'NEWEST' ? 'publishedAt' : 'askingPrice';
    return this.db.resaleListing.findMany({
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
      orderBy:
        sort === 'COMMISSION_DESC'
          ? [{ id: 'desc' }]
          : [{ [column]: direction(sort) }, { id: 'desc' }],
      take: limit + 1,
    });
  }

  /** `unkeyed` là tin có từ trước khi schema lưu khóa model; service tự tính khóa để ghép. */
  async findSameModel({ category, modelKey, exclude }: ModelMatch, now: Date) {
    const where = {
      ...marketVisibility(now),
      category,
      id: { not: exclude },
      soldAt: null,
      AND: [{ OR: [{ heldUntil: null }, { heldUntil: { lte: now } }] }],
    } satisfies Prisma.ResaleListingWhereInput;
    const [keyed, unkeyed] = await Promise.all([
      this.db.resaleListing.findMany({
        where: { ...where, modelKey },
        orderBy: cheapestFirst,
        take: SAME_MODEL_MAX,
      }),
      this.db.resaleListing.findMany({
        where: { ...where, modelKey: null, brand: { not: '' }, model: { not: '' } },
        orderBy: cheapestFirst,
      }),
    ]);
    return { keyed, unkeyed };
  }
}

function after(
  sort: MarketQuery['sort'],
  cursor: MarketKey,
): Prisma.ResaleListingWhereInput | null {
  const { comparison, includeTie, tieId } = boundary(sort, 'LISTING', cursor);
  const id = tieId ? { lt: tieId } : undefined;
  if (sort === 'COMMISSION_DESC') {
    if (USED_COMMISSION_PERCENT < cursor.value) return {};
    return USED_COMMISSION_PERCENT === cursor.value && includeTie ? { id } : null;
  }
  const column = sort === 'NEWEST' ? 'publishedAt' : 'askingPrice';
  const value = column === 'publishedAt' ? new Date(cursor.value) : cursor.value;
  return {
    OR: [{ [column]: { [comparison]: value } }, ...(includeTie ? [{ [column]: value, id }] : [])],
  };
}
