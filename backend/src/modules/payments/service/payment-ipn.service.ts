/**
 * Layer service HC-36: xử lý callback server-to-server từ PaymentsController.
 * Gọi Strategy xác thực, policy IPN, Repository và BookingTransitionService trong luồng ghi.
 */
import { forwardRef, Inject, Injectable, Logger } from '@nestjs/common';
import {
  paymentSucceededSchema,
  VNP_IPN_RESPONSE_CODE,
  VNP_IPN_RESPONSE_MESSAGE,
  type VnpIpnResponse,
  type VnpIpnResponseCode,
} from '@homecare/shared';
import { Counter } from 'prom-client';
import { AuditService } from '../../../common/audit/audit.service';
import { metricsRegistry } from '../../../common/metrics/metrics';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { BookingQueryService, BookingTransitionService } from '../../booking';
import { decideIpn } from '../domain/payment-ipn';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../provider/payment-provider';
import { PaymentRepository } from '../repository/payment.repository';
import { CustomerDebtService } from './customer-debt.service';
import type { Payment } from '../../../generated/prisma/client';
import { TopUpService } from './top-up.service';

// Theo dõi lỗi và IPN lặp chỉ theo mã cố định, không đưa chữ ký hoặc mã giao dịch vào metric.
const paymentIpnTotal = new Counter({
  name: 'payment_ipn_total',
  help: 'Payment IPN responses by merchant response code',
  labelNames: ['code'] as const,
  registers: [metricsRegistry],
});

@Injectable()
export class PaymentIpnService {
  private readonly logger = new Logger(PaymentIpnService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentRepository,
    @Inject(forwardRef(() => BookingQueryService)) private readonly bookings: BookingQueryService,
    @Inject(forwardRef(() => BookingTransitionService))
    private readonly transitions: BookingTransitionService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly debts: CustomerDebtService,
    private readonly topUps: TopUpService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  async handle(query: unknown): Promise<VnpIpnResponse> {
    const { params, signatureValid, payload } = this.provider.verifyCallback(query);
    let code: VnpIpnResponseCode;
    try {
      // [QUAN TRỌNG] ADR-0003/0009: ghi lần gửi trước, rồi quyết định dưới khóa. Nếu xác nhận thu tiền,
      // Payment, booking, lịch sử, audit và Outbox cùng commit theo CLAUDE.md quy tắc 5.
      code = await this.prisma.$transaction(async (tx) => {
        const eventId = await this.payments.recordIpn(
          this.provider.name,
          payload,
          signatureValid,
          tx,
        );
        const payment =
          params && signatureValid ? await this.lockPayment(params.vnp_TxnRef, tx) : null;
        if (payment) await this.payments.linkIpn(eventId, payment.id, tx);

        if (params && signatureValid && !payment) {
          const topUp = await this.topUps.findByReference(params.vnp_TxnRef, tx);
          if (topUp) return this.topUps.handleIpn(topUp, params, tx);
        }

        const now = new Date();
        const decision = decideIpn(payment, params, signatureValid, now);
        if (!('status' in decision) || !payment || !params) return decision.code;

        // Mã giao dịch ngân hàng và mốc thu tiền chỉ ghi khi cổng xác nhận đã thu thành công.
        const succeeded = decision.status === 'SUCCEEDED';
        await this.payments.update(
          payment.id,
          {
            status: decision.status,
            ...(succeeded ? { paidAt: now, providerTxnNo: params.vnp_TransactionNo } : {}),
          },
          tx,
        );
        if (succeeded) {
          if (!payment.debtId || (await this.debts.isServiceDebt(payment.debtId, tx))) {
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
          await this.debts.settlePayment(payment, now, tx);
        } else {
          // Khoản hủy/thất bại được kiểm toán riêng để khách có thể mở giao dịch mới (ADR-0009).
          await this.audit.record(
            {
              action: decision.status === 'CANCELLED' ? 'payment.cancelled' : 'payment.failed',
              entityType: 'payment',
              entityId: payment.id,
              metadata: { bookingId: payment.bookingId, responseCode: params.vnp_ResponseCode },
            },
            tx,
          );
        }
        return decision.code;
      });
    } catch (error) {
      // 99 cho cổng thử lại sau rollback. Chỉ log loại lỗi, tránh lộ query hoặc chữ ký (quy tắc 8).
      this.logger.error(
        { errorType: error instanceof Error ? error.name : 'Unknown' },
        'Giao dịch IPN bị rollback',
      );
      code = VNP_IPN_RESPONSE_CODE.UNKNOWN_ERROR;
    }
    paymentIpnTotal.inc({ code });
    return { RspCode: code, Message: VNP_IPN_RESPONSE_MESSAGE[code] };
  }

  private async lockPayment(txnRef: string, tx: DbClient) {
    // HC-105: phương thức CASH nằm ngoài cả tra cứu IPN và quyết định của cổng.
    const payment = await this.payments.findGatewayByReference(txnRef, this.provider.name, tx);
    if (!payment) return null;

    // Khóa booking trước payment như luồng tạo. IPN lặp và khách mở lượt mới phải đợi nhau;
    // sau đó đọc lại payment dưới khóa để thấy cả thay đổi từ job hết hạn.
    await this.bookings.getWorkflowContext(payment.bookingId, tx);
    return this.payments.lockById(payment.id, tx);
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
