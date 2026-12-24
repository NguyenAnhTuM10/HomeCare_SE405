/**
 * Layer repository: đọc và ghi bảng resale thay cho service (spec §6.7, §8).
 * Các use case truyền transaction để khóa và lưu một lượt thay đổi cùng nhau.
 * Spring: @Repository, Prisma thay cho JPA. Các hàm `lock…` tương đương PESSIMISTIC_WRITE (SELECT … FOR UPDATE).
 */
import { RESALE_INSPECTED_CATEGORIES, type ResaleMarketQuery } from '@homecare/shared';
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { Prisma, type ResaleCategory } from '../../../generated/prisma/client';

const include = { currentInspection: true } as const;

// §5: mọi lần đọc của người mua lọc ở đây, cả khi job hết hạn chưa chạy.
export const SELF_DECLARED_TTL_MS = 60 * 86_400_000;

export function marketVisibility(
  now: Date,
  grade?: ResaleMarketQuery['grade'],
  includeSold = false,
): Prisma.ResaleListingWhereInput {
  const base = { suspended: false, askingPrice: { not: null }, publishedAt: { not: null } };
  return {
    ...base,
    ...(includeSold ? {} : { status: 'PUBLISHED', soldAt: null }),
    OR: [
      // Bán xong thì tin ẩn nhưng thẻ gắn ở bài viết và Trưng bày vẫn hiện "Đã bán" (market.md mục 2.2).
      ...(includeSold ? [{ status: 'HIDDEN' as const, soldAt: { not: null } }] : []),
      {
        status: 'PUBLISHED',
        soldAt: null,
        category: { in: [...RESALE_INSPECTED_CATEGORIES] },
        currentInspection: {
          issuedAt: { not: null },
          invalidatedAt: null,
          expiresAt: { gt: now },
          disputeOpen: false,
          grade: grade ?? { in: ['GOOD', 'FAIR'] },
        },
      },
      ...(grade
        ? []
        : [
            {
              status: 'PUBLISHED' as const,
              soldAt: null,
              category: { notIn: [...RESALE_INSPECTED_CATEGORIES] },
              publishedAt: { gt: new Date(now.getTime() - SELF_DECLARED_TTL_MS) },
              title: { not: null },
              condition: { not: null },
            },
          ]),
    ],
  };
}

@Injectable()
export class ResaleRepository {
  constructor(private readonly prisma: PrismaService) {}

  listMarket(
    { category, grade, district, minPrice, maxPrice, limit }: ResaleMarketQuery,
    cursor: { publishedAt: Date; id: string } | null,
    now: Date,
    tx: DbClient = this.prisma,
  ) {
    return tx.resaleListing.findMany({
      where: {
        AND: [
          marketVisibility(now, grade),
          { category, district, askingPrice: { gte: minPrice, lte: maxPrice } },
          // §7: cùng mili giây thì id phân định thứ tự còn lại, kể cả khi có tin mới chen đầu.
          cursor
            ? {
                OR: [
                  { publishedAt: { lt: cursor.publishedAt } },
                  { publishedAt: cursor.publishedAt, id: { lt: cursor.id } },
                ],
              }
            : {},
        ],
      },
      include,
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
  }

  findMarketListing(id: string, now: Date, tx: DbClient = this.prisma) {
    return tx.resaleListing.findFirst({ where: { ...marketVisibility(now), id }, include });
  }

  /** Tin còn trên chợ hoặc đã bán qua sàn: đủ để xem ảnh của thẻ, không đủ để mua hay nhắn. */
  findShownListing(id: string, now: Date) {
    return this.prisma.resaleListing.findFirst({
      where: { ...marketVisibility(now, undefined, true), id },
    });
  }

  // §5: dùng đúng bộ lọc của chợ khi dựng nhiều cuộc trò chuyện.
  async marketListingIds(ids: string[], now: Date): Promise<Set<string>> {
    const rows = await this.prisma.resaleListing.findMany({
      where: { ...marketVisibility(now), id: { in: ids } },
      select: { id: true },
    });
    return new Set(rows.map(({ id }) => id));
  }

  findOwnedById(id: string, sellerId: string, tx: DbClient = this.prisma) {
    return tx.resaleListing.findFirst({ where: { id, sellerId }, include });
  }

  listOwned(sellerId: string, tx: DbClient = this.prisma) {
    return tx.resaleListing.findMany({
      where: { sellerId },
      include,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
  }

  // §6.7: lọc chủ trước khi khóa, rồi service đọc lại trạng thái dưới khóa.
  async lockListing(id: string, sellerId: string | null, tx: DbClient): Promise<boolean> {
    const owner = sellerId === null ? Prisma.empty : Prisma.sql`AND seller_id = ${sellerId}::uuid`;
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM resale_listings WHERE id = ${id}::uuid ${owner} FOR UPDATE
    `;
    return rows.length === 1;
  }

  findListing(id: string, tx: DbClient = this.prisma) {
    return tx.resaleListing.findUnique({ where: { id }, include });
  }

  createListing(data: Prisma.ResaleListingUncheckedCreateInput, tx: DbClient) {
    return tx.resaleListing.create({ data, include });
  }

  updateListing(id: string, data: Prisma.ResaleListingUncheckedUpdateInput, tx: DbClient) {
    return tx.resaleListing.update({
      where: { id },
      data: { ...data, version: { increment: 1 } },
      include,
    });
  }

  // §6.2: tin đang hiện của cùng một máy mà phiếu đã hết hạn; dùng để trả chỗ serial cho tin mới.
  findExpiredPublished(
    machine: { category: ResaleCategory; serialKey: string },
    now: Date,
    tx: DbClient,
  ) {
    return tx.resaleListing.findMany({
      where: { ...machine, status: 'PUBLISHED', currentInspection: { expiresAt: { lte: now } } },
      select: { id: true, currentInspectionId: true },
    });
  }

  findInspection(bookingId: string, tx: DbClient = this.prisma) {
    return tx.resaleInspection.findUnique({ where: { bookingId }, include: { listing: true } });
  }

  findInspectionById(id: string, tx: DbClient = this.prisma) {
    return tx.resaleInspection.findUnique({ where: { id }, include: { listing: true } });
  }

  createInspection(data: Prisma.ResaleInspectionUncheckedCreateInput, tx: DbClient) {
    return tx.resaleInspection.create({ data });
  }

  updateInspection(id: string, data: Prisma.ResaleInspectionUncheckedUpdateInput, tx: DbClient) {
    return tx.resaleInspection.update({ where: { id }, data });
  }

  addHistory(data: Prisma.ResaleListingHistoryUncheckedCreateInput, tx: DbClient) {
    return tx.resaleListingHistory.create({ data });
  }
}
