/**
 * Layer service HC-126/HC-128: IPN, trang quay về và worker cùng xác nhận khoản thu.
 * Theo ADR-0003 và ADR-0009, chỉ ghi tiền từ kết quả đã xác thực dưới khóa của giao dịch.
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  paymentSucceededSchema,
  VNP_IPN_RESPONSE_CODE,
  VNP_AMOUNT_MULTIPLIER,
  technicianTopUpFailedEventSchema,
  technicianTopUpSucceededEventSchema,
  type PaymentMismatchDetail,
  type PaymentStatus,
  type VnpIpnResponseCode,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { BookingQueryService, BookingTransitionService } from '../../booking';
import { decideIpn, type IpnParams } from '../domain/payment-ipn';
import {
  PAYMENT_PROVIDER,
  type PaymentProvider,
  type GatewayQueryResult,
} from '../provider/payment-provider';
import { PaymentRepository } from '../repository/payment.repository';
import { DebtCollectionService } from './debt-collection.service';
import type { Payment, TechnicianTopUp } from '../../../generated/prisma/client';
import { LedgerRepository } from '../repository/ledger.repository';
import { DispatchLimitService } from './dispatch-limit.service';

type Source = PaymentMismatchDetail['source'];
type ResultStatus = 'SUCCEEDED' | 'CANCELLED' | 'FAILED';
type Evidence = Omit<IpnParams, 'vnp_TmnCode'>;
export interface SettlementResult {
  code: VnpIpnResponseCode;
  status?: PaymentStatus;
  target?: Pick<Payment, 'bookingId' | 'debtId'> | 'top-up';
  mismatch?: PaymentMismatchDetail['kind'];
}

@Injectable()
export class PaymentSettlementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentRepository,
    private readonly bookings: BookingQueryService,
    private readonly transitions: BookingTransitionService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly debts: DebtCollectionService,
    private readonly ledger: LedgerRepository,
    private readonly dispatchLimit: DispatchLimitService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  // ADR-0003: HMAC chỉ bao phủ trường vnp_. Từ chối cả tham số điều hướng thêm vào URL trả về.
  callback(query: unknown, source: 'ipn' | 'return'): Promise<SettlementResult> {
    const { params, signatureValid, payload } = this.provider.verifyCallback(query);
    const unexpected =
      source === 'return' && Object.keys(query ?? {}).some((key) => !key.startsWith('vnp_'));
    return this.prisma.$transaction(async (tx) => {
      // [QUAN TRỌNG] ADR-0003/0009: ghi lần gửi trước, rồi quyết định dưới khóa. Nếu xác nhận thu tiền,
      // Payment, booking, lịch sử, audit và Outbox cùng commit theo CLAUDE.md quy tắc 5.
      const eventId = await this.payments.recordCallback(
        source,
        this.provider.name,
        payload,
        signatureValid,
        tx,
      );
      if (!params || !signatureValid || unexpected) {
        return {
          code: decideIpn(null, unexpected ? null : params, signatureValid, new Date()).code,
        };
      }
      return this.settle(params, source, tx, eventId);
    });
  }

  // HC-128: provider đã kiểm chữ ký và mã tham chiếu. Chỉ hai kết quả này được vào luồng tiền.
  reconcile(txnRef: string, result: Extract<GatewayQueryResult, { amount: number }>) {
    const code = result.outcome === 'paid' ? '00' : '07';
    return this.prisma.$transaction((tx) =>
      this.settle(
        {
          vnp_TxnRef: txnRef,
          vnp_TransactionNo: result.providerTxnNo,
          vnp_Amount: String(result.amount * VNP_AMOUNT_MULTIPLIER),
          vnp_ResponseCode: code,
          vnp_TransactionStatus: code,
        },
        'reconcile',
        tx,
      ),
    );
  }

  private async settle(
    params: Evidence,
    source: Source,
    tx: DbClient,
    eventId?: string,
  ): Promise<SettlementResult> {
    // HC-105: phương thức CASH nằm ngoài cả tra cứu IPN và quyết định của cổng.
    const provider = this.provider.name;
    const found = await this.payments.findGatewayByReference(params.vnp_TxnRef, provider, tx);
    // Khóa booking trước payment như luồng tạo. IPN lặp và khách mở lượt mới phải đợi nhau;
    // sau đó đọc lại payment dưới khóa để thấy cả thay đổi từ job hết hạn.
    const booking = found ? await this.bookings.getWorkflowContext(found.bookingId, tx) : null;
    const payment = found ? await this.payments.lockById(found.id, tx) : null;
    if (payment && eventId) await this.payments.linkCallback(eventId, payment.id, tx);
    const topUp = found ? null : await this.payments.lockTopUp(params.vnp_TxnRef, provider, tx);
    const row = payment ?? topUp;
    if (!row) return { code: VNP_IPN_RESPONSE_CODE.NOT_FOUND };
    const now = new Date();
    const decision = decideIpn({ ...row, method: 'GATEWAY' }, params, true, now);
    const target = payment
      ? { bookingId: payment.bookingId, debtId: payment.debtId }
      : ('top-up' as const);

    // PAY-7: giữ đúng số tiền cổng báo để admin kiểm tra, không dùng số này ghi sổ.
    const mismatch = async (
      kind: PaymentMismatchDetail['kind'],
      code: VnpIpnResponseCode,
    ): Promise<SettlementResult> => {
      await this.payments.recordMismatch(
        {
          kind,
          targetId: row.id,
          targetType: payment ? 'PAYMENT' : 'TOP_UP',
          expectedAmount: row.amount,
          receivedAmount: Number(params.vnp_Amount) / VNP_AMOUNT_MULTIPLIER,
          provider,
          providerTransactionNo: params.vnp_TransactionNo,
          source,
        },
        tx,
      );
      return { code, target, mismatch: kind };
    };
    if (decision.code === '04') return mismatch('AMOUNT', '04');
    if ('review' in decision) return mismatch('REVIEW', '00');
    if (!('status' in decision)) return { code: decision.code, target, status: row.status };

    if (payment && booking) {
      // ADR-0009: cùng khóa booking với thu tiền mặt. Chỉ lượt đầu được tất toán và phát event.
      let complete = false;
      if (decision.status === 'SUCCEEDED') {
        const context = await this.bookings.getPaymentContext(
          payment.bookingId,
          booking.customerId,
          tx,
        );
        if (context.paymentStatus === 'PAID') return mismatch('DOUBLE_PAYMENT', '02');
        const debt = await this.debts.settlePayment(payment, now, tx);
        if (debt === 'duplicate') return mismatch('DOUBLE_PAYMENT', '02');
        complete = debt === 'complete';
      }
      await this.applyPayment(payment, params, decision.status, complete, now, tx);
    } else if (topUp) {
      await this.applyTopUp(topUp, params.vnp_TransactionNo, decision.status, now, tx);
    }
    return { code: decision.code, target, status: decision.status };
  }

  private async applyPayment(
    payment: Payment,
    params: Evidence,
    status: ResultStatus,
    complete: boolean,
    now: Date,
    tx: DbClient,
  ) {
    // Mã giao dịch ngân hàng và mốc thu tiền chỉ ghi khi cổng xác nhận đã thu thành công.
    const succeeded = status === 'SUCCEEDED';
    await this.payments.update(
      payment.id,
      {
        status,
        ...(succeeded ? { paidAt: now, providerTxnNo: params.vnp_TransactionNo } : {}),
      },
      tx,
    );
    if (succeeded) {
      // Phí hủy muộn chỉ tất toán nợ, lịch giữ CANCELLED; các khoản còn lại hoàn tất lịch.
      if (complete) {
        await this.confirmBooking(payment, now, tx);
      } else {
        await this.audit.record(
          {
            action: 'payment.succeeded',
            entityType: 'payment',
            entityId: payment.id,
            metadata: {
              bookingId: payment.bookingId,
              debtId: payment.debtId,
              amount: payment.amount,
            },
          },
          tx,
        );
      }
    } else {
      // Khoản hủy/thất bại được kiểm toán riêng để khách có thể mở giao dịch mới (ADR-0009).
      await this.audit.record(
        {
          action: status === 'CANCELLED' ? 'payment.cancelled' : 'payment.failed',
          entityType: 'payment',
          entityId: payment.id,
          metadata: { bookingId: payment.bookingId, responseCode: params.vnp_ResponseCode },
        },
        tx,
      );
    }
  }

  // HC-107: chỉ ghi có dưới khóa KTV và cùng transaction với audit, outbox.
  private async applyTopUp(
    current: TechnicianTopUp,
    providerTxnNo: string,
    status: ResultStatus,
    now: Date,
    tx: DbClient,
  ) {
    const succeeded = status === 'SUCCEEDED';
    await this.payments.updateTopUp(
      current.id,
      { status, ...(succeeded ? { paidAt: now, providerTxnNo } : {}) },
      tx,
    );
    if (!succeeded) {
      await this.audit.record(
        {
          action: 'technician.top_up_failed',
          entityType: 'technician_top_up',
          entityId: current.id,
          metadata: { status },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'technician.top_up_failed',
        aggregateType: 'technician_top_up',
        aggregateId: current.id,
        payload: technicianTopUpFailedEventSchema.parse({
          topUpId: current.id,
          technicianId: current.technicianId,
          status,
        }),
      });
      return;
    }
    await this.ledger.lockTechnician(current.technicianId, tx);
    const { entry, inserted } = await this.ledger.insertEntry(
      {
        technicianId: current.technicianId,
        kind: 'TOP_UP',
        amount: current.amount,
        status: 'AVAILABLE',
        availableAt: now,
        releasedAt: now,
        sourceKey: `technician.top_up_succeeded:${current.id}`,
      },
      tx,
    );
    if (inserted) await this.dispatchLimit.reconcile(current.technicianId, tx);
    const payload = technicianTopUpSucceededEventSchema.parse({
      topUpId: current.id,
      technicianId: current.technicianId,
      entryId: entry.id,
      amount: current.amount,
      paidAt: now.toISOString(),
    });
    await this.audit.record(
      {
        action: 'technician.top_up_succeeded',
        entityType: 'technician_top_up',
        entityId: current.id,
        metadata: payload,
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: 'technician.top_up_succeeded',
      aggregateType: 'technician_top_up',
      aggregateId: current.id,
      payload,
    });
  }

  private async confirmBooking(payment: Payment, paidAt: Date, tx: DbClient) {
    // ADR-0009: BookingTransitionService tự đặt PAID và ghi lịch sử khi chuyển COMPLETED.
    await this.transitions.transition(
      payment.bookingId,
      'COMPLETED',
      { kind: 'SYSTEM' },
      { paymentConfirmed: true },
      tx,
    );
    const payload = paymentSucceededSchema.parse({
      paymentId: payment.id,
      bookingId: payment.bookingId,
      amount: payment.amount,
      paidAt: paidAt.toISOString(),
    });
    await this.audit.record(
      {
        action: 'payment.succeeded',
        entityType: 'payment',
        entityId: payment.id,
        metadata: payload,
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: 'payment.succeeded',
      aggregateType: 'payment',
      aggregateId: payment.id,
      payload,
    });
  }
}
