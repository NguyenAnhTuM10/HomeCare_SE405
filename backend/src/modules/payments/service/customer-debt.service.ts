import { forwardRef, Inject, Injectable } from '@nestjs/common';
import {
  paymentCancellationFeeConfirmedSchema,
  type BookingCancellationFeeAssessed,
  type CustomerDebtDetail,
  type CustomerDebtListResponse,
  type ReportableUncollectedResponse,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { CustomerDebt, Payment } from '../../../generated/prisma/client';
import { BookingQueryService } from '../../booking';
import { CustomerDebtRepository } from '../repository/customer-debt.repository';
import { PaymentRepository } from '../repository/payment.repository';

const REPORT_DELAY_MS = 24 * 60 * 60_000;

function toDetail(debt: CustomerDebt): CustomerDebtDetail {
  return {
    id: debt.id,
    bookingId: debt.bookingId,
    kind: debt.kind,
    amount: debt.amount,
    status: debt.status,
    createdAt: debt.createdAt.toISOString(),
    paidAt: debt.paidAt?.toISOString() ?? null,
  };
}

@Injectable()
export class CustomerDebtService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly debts: CustomerDebtRepository,
    @Inject(forwardRef(() => BookingQueryService)) private readonly bookings: BookingQueryService,
    private readonly payments: PaymentRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async listMine(customerId: string): Promise<CustomerDebtListResponse> {
    return { debts: (await this.debts.listOpen(customerId)).map(toDetail) };
  }

  async listReportable(technicianId: string): Promise<ReportableUncollectedResponse> {
    const cutoff = new Date(Date.now() - REPORT_DELAY_MS);
    const candidates = await this.bookings.listUncollectedForTechnician(technicianId, cutoff);
    if (!candidates.length) return { bookings: [] };
    const blocked = await this.debts.blockedReports(
      candidates.map((row) => row.bookingId),
      new Date(),
    );
    const bookings = candidates
      .filter((row) => row.total > 0 && !blocked.has(row.bookingId))
      .map((row) => ({ ...row, workDoneAt: row.workDoneAt.toISOString() }));
    return { bookings };
  }

  async reportUncollected(bookingId: string, technicianId: string): Promise<CustomerDebtDetail> {
    return this.prisma.$transaction(async (tx) => {
      const booking = await this.bookings.getUncollectedContext(bookingId, technicianId, tx);
      const now = new Date();
      if (!booking.workDoneAt || booking.workDoneAt.getTime() + REPORT_DELAY_MS > now.getTime()) {
        throw AppException.conflict(
          'PAYMENT_NOT_ALLOWED',
          'Chưa đủ 24 giờ từ khi hoàn thành công việc',
        );
      }
      if (booking.total <= 0) {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt không có khoản tiền cần thu');
      }
      if ((await this.payments.findLatestCash(bookingId, tx))?.status === 'PENDING') {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt đang chờ xác nhận tiền mặt');
      }
      if (await this.payments.findActiveGateway(bookingId, now, tx)) {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Lịch đặt đang thanh toán qua cổng');
      }
      await this.debts.lockCustomer(booking.customerId, tx);
      const existing = await this.debts.findByBookingKind(bookingId, 'UNPAID_SERVICE', tx);
      if (existing) return toDetail(existing);
      const debt = await this.debts.create(
        {
          customerId: booking.customerId,
          bookingId,
          technicianId,
          kind: 'UNPAID_SERVICE',
          amount: booking.total,
        },
        tx,
      );
      await this.recordCreated(debt, technicianId, 'TECHNICIAN', tx);
      return toDetail(debt);
    });
  }

  async assessCancellationFee(fee: BookingCancellationFeeAssessed, tx: DbClient): Promise<void> {
    await this.debts.lockCustomer(fee.customerId, tx);
    if (await this.debts.findByBookingKind(fee.bookingId, 'LATE_CANCELLATION', tx)) return;
    const debt = await this.debts.create(
      {
        customerId: fee.customerId,
        bookingId: fee.bookingId,
        technicianId: fee.technicianId,
        kind: 'LATE_CANCELLATION',
        amount: fee.amount,
        technicianShare: fee.technicianShare,
      },
      tx,
    );
    await this.recordCreated(debt, null, null, tx);
  }

  // Called after a gateway IPN or cash confirmation in the same transaction.
  async isServiceDebt(id: string, tx: DbClient): Promise<boolean> {
    const debt = await this.debts.findById(id, tx);
    if (!debt) throw AppException.notFound('Không tìm thấy khoản nợ');
    return debt.kind === 'UNPAID_SERVICE';
  }

  async settlePayment(payment: Payment, paidAt: Date, tx: DbClient): Promise<void> {
    const debt = payment.debtId
      ? await this.debts.findById(payment.debtId, tx)
      : await this.debts.findByBookingKind(payment.bookingId, 'UNPAID_SERVICE', tx);
    if (!debt || debt.status === 'PAID') return;
    if (debt.amount !== payment.amount || debt.bookingId !== payment.bookingId) {
      throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Giao dịch không khớp khoản nợ');
    }
    await this.debts.lockCustomer(debt.customerId, tx);
    const updated = await this.debts.markPaid(debt.id, paidAt, tx);
    if (updated.count === 0) return;
    await this.audit.record(
      {
        action: 'customer_debt.paid',
        entityType: 'customer_debt',
        entityId: debt.id,
        metadata: { bookingId: debt.bookingId, paymentId: payment.id, amount: debt.amount },
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: 'customer_debt.paid',
      aggregateType: 'customer_debt',
      aggregateId: debt.id,
      payload: {
        debtId: debt.id,
        bookingId: debt.bookingId,
        paymentId: payment.id,
        paidAt: paidAt.toISOString(),
      },
    });
    if (debt.kind === 'LATE_CANCELLATION' && debt.technicianId && debt.technicianShare > 0) {
      const payload = paymentCancellationFeeConfirmedSchema.parse({
        paymentId: payment.id,
        bookingId: debt.bookingId,
        amount: debt.amount,
        technicianId: debt.technicianId,
        technicianShare: debt.technicianShare,
        paidAt: paidAt.toISOString(),
      });
      await this.outbox.enqueue(tx, {
        type: 'payment.cancellation_fee_confirmed',
        aggregateType: 'payment',
        aggregateId: payment.id,
        payload,
      });
    }
  }

  private async recordCreated(
    debt: CustomerDebt,
    actorId: string | null,
    actorRole: 'TECHNICIAN' | null,
    tx: DbClient,
  ): Promise<void> {
    const payload = {
      debtId: debt.id,
      bookingId: debt.bookingId,
      customerId: debt.customerId,
      kind: debt.kind,
      amount: debt.amount,
    };
    await this.audit.record(
      {
        action: 'customer_debt.created',
        entityType: 'customer_debt',
        entityId: debt.id,
        actorId,
        actorRole,
        metadata: payload,
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: 'customer_debt.created',
      aggregateType: 'customer_debt',
      aggregateId: debt.id,
      payload,
    });
  }
}
