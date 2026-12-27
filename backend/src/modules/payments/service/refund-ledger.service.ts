import { Injectable } from '@nestjs/common';
import { AuditService } from '../../../common/audit/audit.service';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { Payment, Refund } from '../../../generated/prisma/client';
import { BookingQueryService } from '../../booking';
import { CustomerDebtService } from '../../customer-debts';
import { technicianRefundShare } from '../domain/refund.policy';
import { LedgerRepository } from '../repository/ledger.repository';
import { EarningService } from './earning.service';
import { DispatchLimitService } from './dispatch-limit.service';

@Injectable()
export class RefundLedgerService {
  constructor(
    private readonly ledger: LedgerRepository,
    private readonly debts: CustomerDebtService,
    private readonly earnings: EarningService,
    private readonly bookings: BookingQueryService,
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

    // Lịch trả trước rồi bị hủy: trên khoản này thợ nhiều nhất chỉ có phần phí hủy muộn đã trừ vào đó.
    const prepaidCancelled = context.status === 'CANCELLED' && !payment.debtId;
    const keptFee = prepaidCancelled ? await this.debts.findCancellationFee(bookingId, tx) : null;
    if (prepaidCancelled && keptFee?.status !== 'PAID') return;

    // Khách trả trước thì 24 giờ chờ tính từ lúc xong việc, không phải từ lúc trả.
    const { completedAt } = context;
    const earnedAt = completedAt && completedAt > paidAt ? completedAt : paidAt;
    // Có thể hoàn tiền trước khi Outbox chuyển payment.succeeded tới worker.
    const completed = {
      paymentId,
      bookingId,
      paidAt: earnedAt.toISOString(),
      amount: payment.amount,
    };
    // HC-106: hoàn phí hủy muộn. Tiền này không phải thu nhập dịch vụ nên phần thu hồi của KTV tính trên
    // bút toán phí hủy. Hoàn có thể tới trước khi worker ghi có: khi đó ghi bút toán gốc trước (theo
    // sourceKey nên không trùng) rồi mới thu hồi, để sổ cái không âm vô cớ. Không chia phí thì dừng.
    const debt = payment.debtId ? await this.debts.getById(payment.debtId, tx) : keptFee;
    let earning;
    if (debt?.kind === 'LATE_CANCELLATION') {
      if (!debt.technicianId || !debt.technicianShare) return;
      earning = await this.earnings.recordCancellationFee(
        {
          ...completed,
          amount: debt.amount,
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
    // Phần của thợ tính trên số tiền sinh ra nó. Với lịch trả trước đã hủy đó là tiền phí, phần còn lại đã tự về Ví.
    const paid = keptFee?.amount ?? payment.amount;
    const amount = technicianRefundShare(
      originalAmount,
      paid,
      Math.max(0, previouslyRefunded - (payment.amount - paid)),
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
