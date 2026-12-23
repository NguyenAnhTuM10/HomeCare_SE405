/**
 * Layer repository: đọc ghi `resale_reports`, `resale_user_blocks` và đọc `resale_offers` để kiểm duyệt (spec §6.6, §8).
 * Spring: @Repository, Prisma thay cho JPA. Service truyền `tx` thì câu lệnh nằm trong giao dịch của service đó.
 */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type {
  Prisma,
  ResaleReport,
  ResaleReportStatus,
  ResaleUserBlock,
} from '../../../generated/prisma/client';

export type AdminListingRow = Prisma.ResaleListingGetPayload<{
  include: { currentInspection: true };
}>;
export type AdminReportRow = Prisma.ResaleReportGetPayload<{ include: { listing: true } }>;
export type Position = { at: Date; id: string };

// §7: mốc phân trang vẫn dùng được nếu hàng mốc đổi trạng thái.
function beforePosition(before: Position | null) {
  if (!before) return {};
  return {
    OR: [{ createdAt: { lt: before.at } }, { createdAt: before.at, id: { lt: before.id } }],
  };
}

@Injectable()
export class ResaleModerationRepository {
  constructor(private readonly prisma: PrismaService) {}

  // `pg_advisory_xact_lock` theo id người dùng, tự nhả khi giao dịch kết thúc.
  async lockUser(userId: string, tx: DbClient): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'resale:user:' + userId.toLowerCase()}, 0))`;
  }

  activeBlock(userId: string, tx: DbClient = this.prisma): Promise<ResaleUserBlock | null> {
    return tx.resaleUserBlock.findFirst({ where: { userId, liftedAt: null } });
  }

  blockedAmong(userIds: string[]): Promise<Set<string>> {
    return this.prisma.resaleUserBlock
      .findMany({ where: { userId: { in: userIds }, liftedAt: null }, select: { userId: true } })
      .then((rows) => new Set(rows.map(({ userId }) => userId)));
  }

  createBlock(
    data: Pick<ResaleUserBlock, 'userId' | 'reason' | 'blockedBy'>,
    tx: DbClient,
  ): Promise<ResaleUserBlock> {
    return tx.resaleUserBlock.create({ data });
  }

  liftBlock(userId: string, liftedAt: Date, tx: DbClient): Promise<number> {
    return tx.resaleUserBlock
      .updateMany({ where: { userId, liftedAt: null }, data: { liftedAt } })
      .then(({ count }) => count);
  }

  // Id các tin PUBLISHED của một người, theo thứ tự id để khóa lần lượt không chéo nhau.
  publishedListingIds(sellerId: string, tx: DbClient): Promise<string[]> {
    return tx.resaleListing
      .findMany({
        where: { sellerId, status: 'PUBLISHED' },
        select: { id: true },
        orderBy: { id: 'asc' },
      })
      .then((rows) => rows.map(({ id }) => id));
  }

  blockedListingIds(sellerId: string, tx: DbClient): Promise<string[]> {
    return tx.resaleListing
      .findMany({
        where: { sellerId, status: 'HIDDEN', hiddenReason: 'BLOCKED' },
        select: { id: true },
        orderBy: { id: 'asc' },
      })
      .then((rows) => rows.map(({ id }) => id));
  }

  // Id các tin mà người này còn đề nghị sống ở vai mua, cũng theo thứ tự id.
  listingIdsWithActiveOffersFrom(buyerId: string, tx: DbClient): Promise<string[]> {
    return this.activeOfferListingIds({ buyerId }, tx);
  }

  listingIdsWithActiveOffersForSeller(sellerId: string, tx: DbClient): Promise<string[]> {
    return this.activeOfferListingIds({ thread: { sellerId } }, tx);
  }

  private activeOfferListingIds(
    where: Prisma.ResaleOfferWhereInput,
    tx: DbClient,
  ): Promise<string[]> {
    return tx.resaleOffer
      .findMany({
        where: { ...where, status: { in: ['PENDING', 'ACCEPTED'] } },
        select: { listingId: true },
        distinct: ['listingId'],
        orderBy: { listingId: 'asc' },
      })
      .then((rows) => rows.map(({ listingId }) => listingId));
  }

  // null khi người này đã báo tin đó (trùng khóa duy nhất), không làm hỏng giao dịch.
  createReport(
    data: Pick<
      ResaleReport,
      'listingId' | 'inspectionId' | 'reporterId' | 'reason' | 'description' | 'photoKeys'
    >,
    tx: DbClient,
  ): Promise<ResaleReport | null> {
    // §8: bỏ qua khóa trùng để giao dịch vẫn dùng được.
    return tx.resaleReport
      .createManyAndReturn({ data: [data], skipDuplicates: true })
      .then(([row]) => row ?? null);
  }

  async hasReport(listingId: string, reporterId: string, tx: DbClient): Promise<boolean> {
    return Boolean(
      await tx.resaleReport.findUnique({
        where: { listingId_reporterId: { listingId, reporterId } },
        select: { id: true },
      }),
    );
  }

  findReport(id: string, tx: DbClient = this.prisma): Promise<AdminReportRow | null> {
    return tx.resaleReport.findUnique({ where: { id }, include: { listing: true } });
  }

  // Chỉ đóng báo cáo còn OPEN; trả số dòng đổi được để phát hiện hai admin xử lý cùng lúc.
  resolveReports(
    where: { id?: string; listingId?: string },
    data: {
      status: Exclude<ResaleReportStatus, 'OPEN'>;
      resolvedBy: string;
      resolution: string;
      resolvedAt: Date;
    },
    tx: DbClient,
  ): Promise<number> {
    return tx.resaleReport
      .updateMany({ where: { ...where, status: 'OPEN' }, data })
      .then(({ count }) => count);
  }

  listListings(
    filter: { status?: Prisma.ResaleListingWhereInput['status']; suspended?: boolean },
    take: number,
    before: Position | null,
  ): Promise<AdminListingRow[]> {
    return this.prisma.resaleListing.findMany({
      where: { ...filter, ...beforePosition(before) },
      take,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: { currentInspection: true },
    });
  }

  findListing(
    id: string,
  ): Promise<
    (AdminListingRow & { history: Prisma.ResaleListingHistoryGetPayload<object>[] }) | null
  > {
    return this.prisma.resaleListing.findUnique({
      where: { id },
      include: {
        currentInspection: true,
        history: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] },
      },
    });
  }

  openReportCounts(listingIds: string[]): Promise<Map<string, number>> {
    return this.prisma.resaleReport
      .groupBy({
        by: ['listingId'],
        where: { listingId: { in: listingIds }, status: 'OPEN' },
        _count: { _all: true },
      })
      .then((rows) => new Map(rows.map(({ listingId, _count }) => [listingId, _count._all])));
  }

  listReports(
    status: ResaleReportStatus | undefined,
    take: number,
    before: Position | null,
  ): Promise<AdminReportRow[]> {
    return this.prisma.resaleReport.findMany({
      where: { status, ...beforePosition(before) },
      take,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: { listing: true },
    });
  }

  // Đếm theo KTV trên các phiếu đã nộp, một câu truy vấn.
  // Máy phải trượt lần đầu mới được sửa, nên phiếu có `rechecked_at` luôn tính là không đạt ở lần đầu.
  technicianCounts(): Promise<
    {
      technicianId: string;
      reports: number;
      failed: number;
      repaired: number;
      repairedPassed: number;
    }[]
  > {
    return this.prisma.$queryRaw`
      SELECT technician_id AS "technicianId", COUNT(*)::int AS reports,
             COUNT(*) FILTER (WHERE grade = 'FAILED' OR rechecked_at IS NOT NULL)::int AS failed,
             COUNT(*) FILTER (WHERE rechecked_at IS NOT NULL)::int AS repaired,
             COUNT(*) FILTER (WHERE rechecked_at IS NOT NULL AND grade IN ('GOOD', 'FAIR'))::int
               AS "repairedPassed"
      FROM resale_inspections
      WHERE technician_id IS NOT NULL AND submitted_at IS NOT NULL
      GROUP BY technician_id ORDER BY technician_id
    `;
  }
}
