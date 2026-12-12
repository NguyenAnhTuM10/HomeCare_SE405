import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../../../common/audit/audit.service';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { Payment, Refund } from '../../../generated/prisma/client';
import { BookingQueryService } from '../../booking';
import { technicianRefundShare } from '../domain/refund.policy';
import { LedgerRepository } from '../repository/ledger.repository';
import { CustomerDebtRepository } from '../repository/customer-debt.repository';
import { EarningService } from './earning.service';
import { DispatchLimitService } from './dispatch-limit.service';

@Injectable()
export class RefundLedgerService {
  constructor(
    private readonly ledger: LedgerRepository,
    private readonly debts: CustomerDebtRepository,
    private readonly earnings: EarningService,
    @Inject(forwardRef(() => BookingQueryService)) private readonly bookings: BookingQueryService,
    private readonly audit: AuditService,
    private readonly dispatchLimit: DispatchLimitService,
  ) {}

  async apply(
    payment: Payment,
    refund: Refund,
    previouslyRefunded: number,
    succeededAt: Date,
    tx: DbClient,
  ) {
    if (!refund.recoverTechnician || !payment.paidAt) return;

    const { bookingId, id: paymentId, paidAt } = payment;
    await this.ledger.lockBooking(bookingId, tx);
    const context = await this.bookings.getEarningContext(bookingId, tx);
    if (!context.technicianId) return;

    // Có thể hoàn tiền trước khi Outbox chuyển payment.succeeded tới worker.
    const completed = {
      paymentId,
      bookingId,
      paidAt: paidAt.toISOString(),
      amount: payment.amount,
    };
    const debt = payment.debtId ? await this.debts.findById(payment.debtId, tx) : null;
    let earning;
    if (debt?.kind === 'LATE_CANCELLATION') {
      if (!debt.technicianId || !debt.technicianShare) return;
      earning = await this.earnings.recordCancellationFee(
        {
          ...completed,
          technicianId: debt.technicianId,
          technicianShare: debt.technicianShare,
        },
        tx,
      );
    } else if (payment.method === 'GATEWAY') {
      earning = await this.earnings.recordPayment(completed, tx);
    } else {
      earning = await this.earnings.recordCash(
        { ...completed, technicianId: context.technicianId },
        tx,
      );
    }
    const originalAmount = earning.originalAmount ?? earning.amount;
    const amount = technicianRefundShare(
      originalAmount,
      payment.amount,
      previouslyRefunded,
      refund.amount,
    );
    if (amount === 0) return;

    // Khoản thu hồi đi theo trạng thái của thu nhập gốc cho tới khi cả hai cùng khả dụng.
    const pending = earning.status !== 'AVAILABLE';
    if (!pending) await this.ledger.lockTechnician(earning.technicianId, tx);
    const { entry, inserted } = await this.ledger.insertEntry(
      {
        technicianId: context.technicianId,
        bookingId,
        paymentId,
        kind: 'REFUND_RECOVERY',
        amount: -amount,
        originalAmount,
        status: pending ? earning.status : 'AVAILABLE',
        availableAt: pending ? earning.availableAt : succeededAt,
        releasedAt: pending ? null : succeededAt,
        sourceKey: 'refund.succeeded:' + refund.id,
      },
      tx,
    );
    if (!inserted) return;
    if (!pending) await this.dispatchLimit.reconcile(earning.technicianId, tx);
    await this.audit.record(
      {
        action: 'ledger.refund_recovered',
        entityType: 'technician_ledger_entry',
        entityId: entry.id,
        actorId: refund.actorId,
        actorRole: 'ADMIN',
        metadata: { refundId: refund.id, paymentId, bookingId, amount: -amount },
      },
      tx,
    );
  }
}
