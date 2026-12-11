/**
 * Layer Repository HC-57: giữ truy vấn sổ cái và trạng thái khiếu nại đã nhận từ Outbox.
 * EarningService truyền transaction để khóa theo booking và ghi cùng audit, Outbox.
 */
import { Injectable } from '@nestjs/common';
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

  findById(id: string, tx?: DbClient) {
    return (tx ?? this.prisma).technicianLedgerEntry.findUnique({ where: { id } });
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

  // [QUAN TRỌNG] source_key gắn với payment.succeeded. Bỏ qua xung đột duy nhất ở DB để
  // Outbox phát lại vẫn tìm được bút toán gốc, giữ nguyên số tiền và hạn đã ghi (quy tắc 5).
  async insertEarning(data: Prisma.TechnicianLedgerEntryCreateManyInput, tx: DbClient) {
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

  findRefundRecovery(paymentId: string, tx: DbClient) {
    return tx.technicianLedgerEntry.findFirst({
      where: { paymentId, kind: 'REFUND_RECOVERY' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  insertRefundRecovery(data: Prisma.TechnicianLedgerEntryCreateManyInput, tx: DbClient) {
    return tx.technicianLedgerEntry.create({ data });
  }

  // Quy tắc 3: cả tổng toàn sổ và danh sách giới hạn đều lọc cùng KTV; id phá hòa khi trùng giờ.
  sumEarningsByStatus(technicianId: string, tx: DbClient) {
    return tx.technicianLedgerEntry.groupBy({
      by: ['status'],
      where: { technicianId },
      _sum: { amount: true },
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
