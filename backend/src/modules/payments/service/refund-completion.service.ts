/**
 * Layer service HC-62/HC-127: khóa và đóng một khoản hoàn, dùng chung cho đường qua cổng và đường thủ công.
 * Nhờ đi qua cùng một chỗ nên sổ cái, trạng thái payment, audit và sự kiện của hai đường không khác nhau.
 */
import { refundFailedSchema, refundSucceededSchema } from '@homecare/shared';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { Payment, Refund } from '../../../generated/prisma/client';
import { BookingQueryService } from '../../booking';
import { CatalogService } from '../../catalog';
import { WalletLedgerService } from '../../wallet';
import { refundDestination } from '../domain/refund.policy';
import { toRefundResult } from '../mapper/refund.mapper';
import { PaymentRepository } from '../repository/payment.repository';
import { RefundRepository } from '../repository/refund.repository';
import { RefundLedgerService } from './refund-ledger.service';

const REFUND_SUCCEEDED = 'refund.succeeded';
const REFUND_FAILED = 'refund.failed';

export interface LockedRefund {
  customerId: string;
  bookingCode: string;
  payment: Payment;
  refund: Refund;
}

@Injectable()
export class RefundCompletionService {
  constructor(
    private readonly bookings: BookingQueryService,
    private readonly catalog: CatalogService,
    private readonly payments: PaymentRepository,
    private readonly refunds: RefundRepository,
    private readonly ledger: RefundLedgerService,
    private readonly wallet: WalletLedgerService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  // [QUAN TRỌNG] Khóa booking TRƯỚC, payment SAU như IPN và tiền mặt (ADR-0009), rồi mới đọc lại khoản hoàn.
  // Đổi thứ tự này sẽ deadlock với luồng xác nhận thanh toán.
  async lock(refundId: string, tx: DbClient): Promise<LockedRefund> {
    // Lần đọc này chỉ để biết phải khóa lịch nào; trạng thái phải đọc lại sau khi đã giữ khóa.
    const found = await this.refunds.findOptional(refundId, tx);
    const target = found && (await this.payments.findById(found.paymentId, tx));
    if (!target) throw AppException.notFound('Không tìm thấy khoản hoàn');
    const { customerId, code } = await this.bookings.getWorkflowContext(target.bookingId, tx);
    const payment = await this.payments.lockById(target.id, tx);
    if (!payment) throw AppException.notFound('Không tìm thấy khoản hoàn');
    const refund = await this.refunds.findById(refundId, tx);
    return { customerId, bookingCode: code, payment, refund };
  }

  // Một đường đóng khoản hoàn để voucher, tiền vào ví, sổ cái, audit và outbox luôn cùng commit.
  async complete(
    locked: LockedRefund,
    providerRefundRef: string | null,
    tx: DbClient,
  ): Promise<Refund> {
    const { payment, refund, customerId, bookingCode } = locked;
    const succeededAt = new Date();
    const voucherCode =
      payment.method === 'CASH'
        ? await this.catalog.issueRefundVoucher(
            refund.id,
            customerId,
            refund.amount,
            succeededAt,
            tx,
          )
        : null;
    if (refundDestination(payment.method, providerRefundRef) === 'WALLET') {
      await this.wallet.creditRefund(
        {
          refundId: refund.id,
          ownerId: customerId,
          amount: refund.amount,
          title: `Hoàn tiền lịch ${bookingCode}`,
        },
        tx,
      );
    }
    const previous = await this.refunds.sum(
      payment.id,
      { status: 'SUCCEEDED', recoverTechnician: true },
      tx,
    );
    await this.ledger.apply(payment, refund, previous, succeededAt, tx);
    const total = await this.refunds.sum(payment.id, { status: 'SUCCEEDED' }, tx);
    const fullyRefunded = total + refund.amount === payment.amount;
    if (fullyRefunded) {
      await this.payments.update(payment.id, { status: 'REFUNDED' }, tx);
    }
    const succeeded = await this.refunds.succeed(
      refund.id,
      { succeededAt, providerRefundRef, voucherCode },
      tx,
    );
    const payload = refundSucceededSchema.parse({
      ...toRefundResult(payment, succeeded, succeededAt),
      customerId,
      disputeId: succeeded.disputeId,
      // Mục đồ cũ dùng để vô hiệu phiếu kiểm định khi phí đã hoàn hết (docs/specs/resale.md mục 6.1).
      fullyRefunded,
    });
    await this.audit.record(
      {
        action: REFUND_SUCCEEDED,
        entityType: 'refund',
        entityId: succeeded.id,
        actorId: succeeded.actorId,
        // Hủy lịch đã trả trước thì hệ thống tự hoàn, không có người duyệt.
        actorRole: succeeded.actorId ? 'ADMIN' : null,
        metadata: {
          ...payload,
          reason: succeeded.reason,
          recoverTechnician: succeeded.recoverTechnician,
          providerRefundRef,
        },
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: REFUND_SUCCEEDED,
      aggregateType: 'refund',
      aggregateId: succeeded.id,
      payload,
    });
    return succeeded;
  }

  // Cổng từ chối dứt khoát. Khoản không còn PENDING thì không ghi audit hay sự kiện lần hai.
  async fail({ payment, refund: current }: LockedRefund, tx: DbClient): Promise<void> {
    // Một request song song đã đóng khoản này thì không ghi audit/sự kiện lần hai.
    if (current.status !== 'PENDING') return;
    await this.refunds.fail(current.id, tx);
    const payload = refundFailedSchema.parse({
      refundId: current.id,
      paymentId: payment.id,
      bookingId: payment.bookingId,
      amount: current.amount,
      disputeId: current.disputeId,
    });
    await this.audit.record(
      {
        action: REFUND_FAILED,
        entityType: 'refund',
        entityId: current.id,
        actorId: current.actorId,
        actorRole: 'ADMIN',
        metadata: { ...payload, reason: current.reason },
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: REFUND_FAILED,
      aggregateType: 'refund',
      aggregateId: current.id,
      payload,
    });
  }
}
