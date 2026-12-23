/**
 * Layer Repository HC-57: giữ truy vấn sổ cái và trạng thái khiếu nại đã nhận từ Outbox.
 * EarningService truyền transaction để khóa theo booking và ghi cùng audit, Outbox.
 */
import { Injectable } from '@nestjs/common';
import type { AdminLedgerQuery } from '@homecare/shared';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';

const RECENT_EARNING_LIMIT = 50;

@Injectable()
export class LedgerRepository {
  constructor(private readonly prisma: PrismaService) {}

  // Khóa tư vấn theo transaction để các lần ghi cùng booking nối tiếp, kể cả khi chưa có bút toán.
  // Namespace riêng giữ khóa của payments độc lập với truy vấn bảng của booking và support (quy tắc 1).
  async lockBooking(bookingId: string, tx: DbClient): Promise<void> {
    await tx.$queryRaw`
      SELECT 1 FROM pg_advisory_xact_lock(
        hashtext('payments.earnings'), hashtext(${bookingId}::uuid::text)
      )
    `;
  }

  // Mọi khoản làm đổi số dư khả dụng và lệnh chi trả nối tiếp nhau theo từng KTV.
  async lockTechnician(technicianId: string, tx: DbClient): Promise<void> {
    await tx.$queryRaw`
      SELECT 1 FROM pg_advisory_xact_lock(
        hashtext('payments.ledger.balance'), hashtext(${technicianId}::uuid::text)
      )
    `;
  }

  sumAvailable(technicianId: string, tx: DbClient) {
    return tx.technicianLedgerEntry.aggregate({
      where: { technicianId, status: 'AVAILABLE' },
      _sum: { amount: true },
    });
  }

  findPositiveBalances(tx: DbClient) {
    return tx.technicianLedgerEntry.groupBy({
      by: ['technicianId'],
      where: { status: 'AVAILABLE' },
      _sum: { amount: true },
      having: { amount: { _sum: { gt: 0 } } },
      orderBy: { technicianId: 'asc' },
    });
  }

  // HC-130: chỉ tổng số dư ròng âm sau khi cộng mọi bút toán khả dụng của từng KTV.
  async negativeBalanceTotals(tx: DbClient) {
    const balances = await tx.technicianLedgerEntry.groupBy({
      by: ['technicianId'],
      where: { status: 'AVAILABLE' },
      _sum: { amount: true },
      having: { amount: { _sum: { lt: 0 } } },
    });
    return {
      total: balances.reduce((total, balance) => total - (balance._sum.amount ?? 0), 0),
      technicians: balances.length,
    };
  }

  // HC-130: tiền mặt lấy phần KTV gốc, các bút toán thu nhập khác lấy số tiền có dấu.
  async sumTechnicianShare(from: Date, to: Date, tx: DbClient): Promise<number> {
    // Dùng ngày thu tiền để phần KTV vào đúng kỳ dù bút toán được ghi sau.
    const [payments] = await tx.$queryRaw<[{ total: bigint }]>`
      SELECT COALESCE(SUM(CASE WHEN l.kind = 'CASH_SETTLEMENT'
        THEN l.original_amount ELSE l.amount END), 0)::bigint AS total
      FROM technician_ledger_entries AS l
      JOIN payments AS p ON l.payment_id = p.id
      WHERE l.kind IN ('EARNING', 'CASH_SETTLEMENT', 'CANCELLATION_FEE')
        AND p.paid_at >= ${from} AND p.paid_at < ${to}
    `;
    // Dùng ngày hoàn tiền để khoản thu hồi có dấu vào cùng kỳ với khoản hoàn.
    const [recoveries] = await tx.$queryRaw<[{ total: bigint }]>`
      SELECT COALESCE(SUM(l.amount), 0)::bigint AS total
      FROM technician_ledger_entries AS l
      JOIN refunds AS r ON l.source_key = 'refund.succeeded:' || r.id::text
      WHERE l.kind = 'REFUND_RECOVERY'
        AND r.succeeded_at >= ${from} AND r.succeeded_at < ${to}
    `;
    return Number(payments.total + recoveries.total);
  }

  findPayouts(sourceKeyPrefix: string, tx: DbClient) {
    return tx.technicianLedgerEntry.findMany({
      where: { kind: 'PAYOUT', sourceKey: { startsWith: sourceKeyPrefix } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  findById(id: string, tx?: DbClient) {
    return (tx ?? this.prisma).technicianLedgerEntry.findUnique({ where: { id } });
  }

  // HC-61: admin xem toàn bộ bút toán, kể cả PENDING/HELD đang bị giữ.
  findAdminPage(query: AdminLedgerQuery) {
    const where: Prisma.TechnicianLedgerEntryWhereInput = {
      ...(query.technicianId ? { technicianId: query.technicianId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.kind ? { kind: query.kind } : {}),
    };
    const skip = (query.page - 1) * query.pageSize;
    return this.prisma.$transaction([
      this.prisma.technicianLedgerEntry.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.pageSize,
      }),
      this.prisma.technicianLedgerEntry.count({ where }),
    ]);
  }

  findBySourceKey(sourceKey: string, tx?: DbClient) {
    return (tx ?? this.prisma).technicianLedgerEntry.findUnique({ where: { sourceKey } });
  }

  findBookingEarning(bookingId: string, tx: DbClient) {
    return tx.technicianLedgerEntry.findFirst({
      where: { bookingId, kind: 'EARNING' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  // Outbox phát lại vẫn tìm được bút toán gốc với số tiền và hạn đã ghi (quy tắc 5).
  async insertEntry(data: Prisma.TechnicianLedgerEntryCreateManyInput, tx: DbClient) {
    const [created] = await tx.technicianLedgerEntry.createManyAndReturn({
      data,
      skipDuplicates: true,
    });
    if (created) return { entry: created, inserted: true };
    const existing = await tx.technicianLedgerEntry.findUniqueOrThrow({
      where: { sourceKey: data.sourceKey },
    });
    return { entry: existing, inserted: false };
  }

  // ADR-0009: tiền gốc và bút toán thu hồi chờ cùng khả dụng trong một transaction.
  async releasePendingRecoveries(
    bookingId: string,
    paymentId: string,
    releasedAt: Date,
    tx: DbClient,
  ): Promise<number> {
    const recoveries = await tx.technicianLedgerEntry.updateManyAndReturn({
      where: { bookingId, paymentId, kind: 'REFUND_RECOVERY', status: 'PENDING' },
      data: { status: 'AVAILABLE', releasedAt },
      select: { amount: true },
    });
    return recoveries.reduce((total, recovery) => total + recovery.amount, 0);
  }

  markAvailable(id: string, releasedAt: Date, tx: DbClient) {
    return tx.technicianLedgerEntry.update({
      where: { id, status: 'PENDING' },
      data: { status: 'AVAILABLE', releasedAt },
    });
  }

  changeDisputeHold(bookingId: string, held: boolean, tx: DbClient) {
    return tx.technicianLedgerEntry.updateManyAndReturn({
      where: { bookingId, status: held ? 'PENDING' : 'HELD' },
      data: { status: held ? 'HELD' : 'PENDING' },
    });
  }

  // Lưu cả sự kiện đến trước payment.succeeded; trùng disputeId thì giữ trạng thái đã nhận.
  recordDisputeOpened(bookingId: string, disputeId: string, tx: DbClient) {
    return tx.technicianEarningDispute.createMany({
      data: { bookingId, disputeId },
      skipDuplicates: true,
    });
  }

  // resolved là mốc cuối của disputeId; nếu đến trước opened, dòng này chặn mở lại do phát lệch thứ tự.
  recordDisputeResolved(bookingId: string, disputeId: string, resolvedAt: Date, tx: DbClient) {
    return tx.technicianEarningDispute.upsert({
      where: { disputeId, bookingId },
      create: { bookingId, disputeId, resolvedAt },
      update: { resolvedAt },
    });
  }

  async hasOpenDispute(bookingId: string, tx: DbClient): Promise<boolean> {
    const dispute = await tx.technicianEarningDispute.findFirst({
      where: { bookingId, resolvedAt: null },
      select: { disputeId: true },
    });
    return dispute !== null;
  }

  // Quy tắc 3: cả tổng toàn sổ và danh sách giới hạn đều lọc cùng KTV; id phá hòa khi trùng giờ.
  sumEarningsByStatus(technicianId: string, tx: DbClient) {
    return tx.technicianLedgerEntry.groupBy({
      by: ['status'],
      where: { technicianId },
      _sum: { amount: true },
    });
  }

  findIncomeRows(technicianId: string, since: Date, tx: DbClient) {
    return tx.technicianLedgerEntry.findMany({
      where: {
        technicianId,
        createdAt: { gte: since },
        kind: { in: ['EARNING', 'CASH_SETTLEMENT', 'CANCELLATION_FEE', 'REFUND_RECOVERY'] },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        bookingId: true,
        createdAt: true,
        kind: true,
        amount: true,
        originalAmount: true,
        status: true,
      },
    });
  }

  findRecentEarnings(technicianId: string, tx: DbClient) {
    return tx.technicianLedgerEntry.findMany({
      where: { technicianId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: RECENT_EARNING_LIMIT,
    });
  }
}
