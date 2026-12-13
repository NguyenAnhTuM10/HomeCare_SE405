import { Injectable } from '@nestjs/common';
import { AuditService } from '../../../common/audit/audit.service';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { Payment, Refund } from '../../../generated/prisma/client';
import { BookingQueryService } from '../../booking';
import { CatalogService } from '../../catalog';
import { computeEarning } from '../domain/earning';
import { technicianRefundShare } from '../domain/refund.policy';
import { LedgerRepository } from '../repository/ledger.repository';
import { EarningService } from './earning.service';

@Injectable()
export class RefundLedgerService {
  constructor(
    private readonly ledger: LedgerRepository,
    private readonly earnings: EarningService,
    private readonly bookings: BookingQueryService,
    private readonly catalog: CatalogService,
    private readonly audit: AuditService,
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
    const earning =
      payment.method === 'GATEWAY'
        ? await this.earnings.recordPayment(
            {
              paymentId,
              bookingId,
              paidAt: paidAt.toISOString(),
              amount: payment.amount,
            },
            tx,
          )
        : null;
    const previousRecovery = earning ? null : await this.ledger.findRefundRecovery(paymentId, tx);
    const originalAmount = earning
      ? (earning.originalAmount ?? earning.amount)
      : (previousRecovery?.originalAmount ??
        computeEarning(context.serviceAmount, await this.catalog.getCommissionRateBp(tx)));
    const amount = technicianRefundShare(
      originalAmount,
      payment.amount,
      previouslyRefunded,
      refund.amount,
    );
    if (amount === 0) return;

    const pending = earning && earning.status !== 'AVAILABLE';
    const entry = pending
      ? await this.ledger.reducePendingEarning(earning.id, amount, originalAmount, tx)
      : await this.ledger.insertRefundRecovery(
          {
            technicianId: context.technicianId,
            bookingId,
            paymentId,
            kind: 'REFUND_RECOVERY',
            amount: -amount,
            originalAmount,
            status: 'AVAILABLE',
            availableAt: succeededAt,
            releasedAt: succeededAt,
            sourceKey: 'refund.succeeded:' + refund.id,
          },
          tx,
        );
    await this.audit.record(
      {
        action: pending ? 'ledger.earning_reduced' : 'ledger.refund_recovered',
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
