/**
 * Layer service HC-57: điều phối ghi, giữ và giải ngân thu nhập KTV theo ADR-0009 mục 3.
 * API và worker dùng chung Policy, Repository, audit và Transactional Outbox.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  earningReleasedSchema,
  ErrorCode,
  type EarningEntry,
  type EarningStatus,
  type MyEarnings,
  type paymentCancellationFeeConfirmedSchema,
  type paymentCashConfirmedSchema,
  type paymentSucceededSchema,
} from '@homecare/shared';
import type { z } from 'zod';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma, TechnicianLedgerEntry } from '../../../generated/prisma/client';
import { BookingQueryService } from '../../booking';
import { CatalogService } from '../../catalog';
import {
  BASIS_POINTS,
  canReleaseEarning,
  computeCancellationFeeShare,
  computeCashSettlement,
  computeEarning,
  earningAvailableAt,
  type EarningReleaseReason,
} from '../domain/earning';
import { incomePeriods, buildIncome } from '../domain/income';
import { toEarningEntry } from '../mapper/earning.mapper';
import { LedgerRepository } from '../repository/ledger.repository';
import { DispatchLimitService } from './dispatch-limit.service';

const LEDGER_ENTITY = 'technician_ledger_entry';
const EARNING_RELEASED = 'ledger.earning_released';

@Injectable()
export class EarningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerRepository,
    private readonly bookings: BookingQueryService,
    private readonly catalog: CatalogService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly dispatchLimit: DispatchLimitService,
  ) {}

  async recordPayment(
    event: z.output<typeof paymentSucceededSchema>,
    tx?: DbClient,
  ): Promise<TechnicianLedgerEntry> {
    if (!tx)
      return this.prisma.$transaction((transaction) => this.recordPayment(event, transaction));

    const { paymentId, bookingId, paidAt } = event;
    // [QUAN TRỌNG] Giữ cùng khóa với khiếu nại; khi phát lại ưu tiên snapshot đã ghi để
    // thay đổi hoa hồng sau này không đổi số tiền hoặc chặn đặt lại job bị lỗi.
    await this.ledger.lockBooking(bookingId, tx);
    const sourceKey = `payment.succeeded:${paymentId.toLowerCase()}`;
    const existing = await this.ledger.findBySourceKey(sourceKey, tx);
    if (existing) return existing;

    const { technicianId, serviceAmount, status } = await this.bookings.getEarningContext(
      bookingId,
      tx,
    );
    // Lịch trả trước rồi hủy vẫn còn khoản thu, nhưng thợ không làm nên không bao giờ có thu nhập dịch vụ.
    if (status === 'CANCELLED')
      throw AppException.conflict(ErrorCode.CONFLICT, 'Lịch đã hủy không có thu nhập cho thợ');
    if (!technicianId) {
      throw AppException.conflict(ErrorCode.CONFLICT, 'Lịch đặt chưa có kỹ thuật viên');
    }
    // PAY-2: có thể nhận khiếu nại trước sự kiện thanh toán; bút toán khi đó vào HELD ngay.
    const held = await this.ledger.hasOpenDispute(bookingId, tx);
    return this.recordEntry(
      {
        technicianId,
        bookingId,
        paymentId,
        kind: 'EARNING',
        amount: await this.calculateEarning(serviceAmount, tx),
        status: held ? 'HELD' : 'PENDING',
        availableAt: earningAvailableAt(paidAt),
        sourceKey,
      },
      tx,
    );
  }

  async recordCash(
    event: z.output<typeof paymentCashConfirmedSchema>,
    tx?: DbClient,
  ): Promise<TechnicianLedgerEntry> {
    if (!tx) return this.prisma.$transaction((transaction) => this.recordCash(event, transaction));

    const { bookingId, technicianId, paymentId, amount, paidAt } = event;
    await this.ledger.lockBooking(bookingId, tx);
    const sourceKey = `payment.cash_confirmed:${paymentId.toLowerCase()}`;
    const existing = await this.ledger.findBySourceKey(sourceKey, tx);
    if (existing) return existing;

    const booking = await this.bookings.getEarningContext(bookingId, tx);
    if (booking.technicianId !== technicianId) {
      throw AppException.conflict(ErrorCode.CONFLICT, 'Kỹ thuật viên không khớp lịch đặt');
    }
    const earning = await this.calculateEarning(booking.serviceAmount, tx);
    return this.recordEntry(
      {
        technicianId,
        bookingId,
        paymentId,
        kind: 'CASH_SETTLEMENT',
        amount: computeCashSettlement(earning, amount),
        originalAmount: earning,
        status: 'AVAILABLE',
        availableAt: new Date(paidAt),
        releasedAt: new Date(paidAt),
        sourceKey,
      },
      tx,
    );
  }

  // Ghi phần phí hủy muộn của KTV. Có tx khi hoàn phí hủy (RefundLedgerService) cần ghi bút toán gốc và
  // thu hồi trong cùng transaction; không có tx thì tự mở (đường sự kiện của worker). sourceKey theo lịch
  // giữ cho hai đường không ghi trùng.
  async recordCancellationFee(
    event: z.output<typeof paymentCancellationFeeConfirmedSchema>,
    tx?: DbClient,
  ): Promise<TechnicianLedgerEntry> {
    if (!tx)
      return this.prisma.$transaction((transaction) =>
        this.recordCancellationFee(event, transaction),
      );
    const { bookingId, technicianId, paymentId, amount, technicianShare, paidAt } = event;
    await this.ledger.lockBooking(bookingId, tx);
    const sourceKey = `payment.cancellation_fee_confirmed:${bookingId.toLowerCase()}`;
    const existing = await this.ledger.findBySourceKey(sourceKey, tx);
    if (existing) return existing;

    const booking = await this.bookings.getWorkflowContext(bookingId, tx, { lock: false });
    if (
      booking.status !== 'CANCELLED' ||
      booking.technicianId !== technicianId ||
      technicianShare !== computeCancellationFeeShare(amount)
    ) {
      throw AppException.conflict(ErrorCode.CONFLICT, 'Khoản phí hủy không khớp lịch đặt');
    }
    return this.recordEntry(
      {
        technicianId,
        bookingId,
        paymentId,
        kind: 'CANCELLATION_FEE',
        amount: technicianShare,
        status: 'AVAILABLE',
        availableAt: new Date(paidAt),
        releasedAt: new Date(paidAt),
        sourceKey,
      },
      tx,
    );
  }

  private async calculateEarning(serviceAmount: number, tx: DbClient): Promise<number> {
    const rate = await this.catalog.getCommissionRateBp(tx);
    if (rate < 0 || rate > BASIS_POINTS) {
      throw new AppException(
        ErrorCode.INTERNAL,
        'Tỷ lệ hoa hồng không hợp lệ',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return computeEarning(serviceAmount, rate);
  }

  private async recordEntry(data: Prisma.TechnicianLedgerEntryCreateManyInput, tx: DbClient) {
    if (data.status === 'AVAILABLE') await this.ledger.lockTechnician(data.technicianId, tx);
    const { entry, inserted } = await this.ledger.insertEntry(data, tx);
    if (!inserted) return entry;
    if (data.status === 'AVAILABLE') await this.dispatchLimit.reconcile(data.technicianId, tx);

    // CLAUDE.md quy tắc 5: audit đi cùng bản ghi; listener đặt job sau khi commit.
    await this.audit.record(
      {
        action: 'ledger.earning_recorded',
        entityType: LEDGER_ENTITY,
        entityId: entry.id,
        metadata: {
          bookingId: entry.bookingId,
          paymentId: entry.paymentId,
          kind: entry.kind,
          amount: entry.amount,
          status: entry.status,
        },
      },
      tx,
    );
    return entry;
  }

  async releaseDue(entryId: string): Promise<void> {
    // Đọc định danh booking và bỏ qua job chạy sớm hoặc đã xử lý để tránh giữ khóa thừa.
    const candidate = await this.ledger.findById(entryId);
    const bookingId = candidate?.bookingId;
    if (
      !bookingId ||
      candidate.kind !== 'EARNING' ||
      !canReleaseEarning(candidate, new Date(), 'TIMER')
    ) {
      return;
    }

    await this.prisma.$transaction(async (tx) => {
      await this.ledger.lockBooking(bookingId, tx);
      // Có thể vừa nhận khiếu nại hoặc khách vừa xác nhận trong lúc job đợi khóa.
      const entry = await this.ledger.findById(entryId, tx);
      if (entry) await this.release(entry, 'TIMER', tx);
    });
  }

  async confirmSatisfaction(bookingId: string, customerId: string): Promise<EarningEntry> {
    return this.prisma.$transaction(async (tx) => {
      // Quy tắc 3: booking kiểm chính chủ trước khi xét trạng thái hoặc đọc bút toán.
      const booking = await this.bookings.getPaymentContext(bookingId, customerId, tx);
      if (booking.status !== 'COMPLETED') {
        throw AppException.conflict(ErrorCode.EARNING_NOT_READY, 'Lịch đặt chưa hoàn tất');
      }

      await this.ledger.lockBooking(bookingId, tx);
      const entry = await this.ledger.findBookingEarning(bookingId, tx);
      if (!entry) {
        throw AppException.conflict(
          ErrorCode.EARNING_NOT_READY,
          'Lịch đặt chưa có bút toán thu nhập',
        );
      }
      // [QUAN TRỌNG] PAY-2: khách xác nhận có thể bỏ qua 24 giờ nhưng không bỏ qua khiếu nại.
      if (entry.status === 'HELD') {
        throw AppException.conflict(
          ErrorCode.EARNING_HELD,
          'Thu nhập đang được giữ do có khiếu nại',
        );
      }
      return toEarningEntry(await this.release(entry, 'SATISFACTION', tx, customerId));
    });
  }

  async holdForDispute(bookingId: string, disputeId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.ledger.lockBooking(bookingId, tx);
      const { count } = await this.ledger.recordDisputeOpened(bookingId, disputeId, tx);
      // Một lần mở phát lại sau resolved không được giữ lại bút toán đã mở khóa.
      if (count > 0) await this.changeDisputeHold(bookingId, disputeId, true, tx);
    });
  }

  async resolveDispute(bookingId: string, disputeId: string, occurredAt: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.ledger.lockBooking(bookingId, tx);
      await this.ledger.recordDisputeResolved(bookingId, disputeId, new Date(occurredAt), tx);
      // [QUAN TRỌNG] Chỉ mở khóa khi tất cả khiếu nại của booking đã kết thúc.
      if (!(await this.ledger.hasOpenDispute(bookingId, tx))) {
        await this.changeDisputeHold(bookingId, disputeId, false, tx);
      }
    });
  }

  async getMine(technicianId: string): Promise<MyEarnings> {
    // Dùng cùng snapshot cho tổng toàn sổ và 50 dòng gần nhất để job giải ngân không làm lệch hai phần.
    return this.prisma.$transaction(
      async (tx) => {
        const totalsByStatus: Record<EarningStatus, number> = { PENDING: 0, AVAILABLE: 0, HELD: 0 };
        for (const { status, _sum } of await this.ledger.sumEarningsByStatus(technicianId, tx)) {
          totalsByStatus[status] = _sum.amount ?? 0;
        }
        const entries = await this.ledger.findRecentEarnings(technicianId, tx);
        const periods = incomePeriods(new Date());
        const rows = await this.ledger.findIncomeRows(
          technicianId,
          new Date(Math.min(periods.week, periods.month)),
          tx,
        );
        const bookings = await this.bookings.findIncomeBookings(
          rows.flatMap((row) => (row.bookingId ? [row.bookingId] : [])),
          tx,
        );
        return {
          income: buildIncome(rows, bookings, periods, totalsByStatus.AVAILABLE),
          totals: {
            pending: totalsByStatus.PENDING,
            available: totalsByStatus.AVAILABLE,
            held: totalsByStatus.HELD,
          },
          entries: entries.map(toEarningEntry),
          dispatchSuspended:
            (await tx.technicianDispatchLimit.findUnique({ where: { technicianId } }))?.suspended ??
            false,
          debtLimit: this.dispatchLimit.debtLimit,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  private async changeDisputeHold(
    bookingId: string,
    disputeId: string,
    held: boolean,
    tx: DbClient,
  ) {
    // HC-62/HC-77 xử lý thu hồi riêng; chỉ các dòng PENDING/HELD thuộc phép chuyển này.
    const entries = await this.ledger.changeDisputeHold(bookingId, held, tx);
    for (const entry of entries) {
      await this.audit.record(
        {
          action: held ? 'ledger.earning_held' : 'ledger.earning_unheld',
          entityType: LEDGER_ENTITY,
          entityId: entry.id,
          metadata: { bookingId, disputeId },
        },
        tx,
      );
      if (!held && entry.kind === 'EARNING') await this.release(entry, 'DISPUTE_RESOLVED', tx);
    }
  }

  private async release(
    entry: TechnicianLedgerEntry,
    reason: EarningReleaseReason,
    tx: DbClient,
    customerId?: string,
  ): Promise<TechnicianLedgerEntry> {
    // [QUAN TRỌNG] Quy tắc 5: sau khi giữ khóa booking của sổ cái, job, API và xử lý khiếu nại
    // dùng chung Policy. Đổi trạng thái, audit và Outbox cùng commit để không phát giải ngân hai lần.
    const releasedAt = new Date();
    const { bookingId, paymentId } = entry;
    if (!bookingId || !canReleaseEarning(entry, releasedAt, reason)) return entry;

    await this.ledger.lockTechnician(entry.technicianId, tx);
    const released = await this.ledger.markAvailable(entry.id, releasedAt, tx);
    const adjustment = paymentId
      ? await this.ledger.releasePendingRecoveries(bookingId, paymentId, releasedAt, tx)
      : 0;
    await this.dispatchLimit.reconcile(entry.technicianId, tx);
    const payload = earningReleasedSchema.parse({
      entryId: entry.id,
      technicianId: entry.technicianId,
      bookingId,
      paymentId: entry.paymentId,
      amount: entry.amount + adjustment,
      releasedAt: releasedAt.toISOString(),
    });
    await this.audit.record(
      {
        action: EARNING_RELEASED,
        entityType: LEDGER_ENTITY,
        entityId: entry.id,
        actorId: customerId,
        actorRole: customerId ? 'CUSTOMER' : null,
        metadata: { ...payload, reason },
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: EARNING_RELEASED,
      aggregateType: LEDGER_ENTITY,
      aggregateId: entry.id,
      payload,
    });
    return released;
  }
}
