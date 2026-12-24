/**
 * Layer service HC-126/HC-128: IPN, trang quay về và worker cùng xác nhận khoản thu.
 * Theo ADR-0003 và ADR-0009, chỉ ghi tiền từ kết quả đã xác thực dưới khóa của giao dịch.
 */
import { ORDER_PAYMENT_TARGET, type OrderPaymentTarget } from '../order-payment.target';
import { Optional, Inject, Injectable } from '@nestjs/common';
import type { PaymentMismatchDetail, PaymentStatus } from '@homecare/shared';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { BookingQueryService } from '../../booking';
import type { GatewayResult } from '../domain/gateway-result';
import { decideSettlement, type SettlementOutcome } from '../domain/settlement.policy';
import {
  PAYMENT_PROVIDER,
  type GatewayQueryResult,
  type PaymentProvider,
} from '../provider/payment-provider';
import { PaymentRepository } from '../repository/payment.repository';
import type { Payment } from '../../../generated/prisma/client';
import { BookingSettlementService } from './booking-settlement.service';
import { TopUpSettlementService } from './top-up-settlement.service';

type Source = PaymentMismatchDetail['source'];

// Ghép loại sai lệch dùng để lưu với kết cục chung cho các đường nhận kết quả.
const mismatchOutcomes = {
  AMOUNT: 'amount_mismatch',
  REVIEW: 'review',
  DOUBLE_PAYMENT: 'double_payment',
} as const;

export interface SettlementResult {
  outcome: SettlementOutcome;
  status?: PaymentStatus;
  target?: Pick<Payment, 'bookingId' | 'debtId'> | { orderId: string } | 'top-up';
}

@Injectable()
export class PaymentSettlementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentRepository,
    private readonly bookings: BookingQueryService,
    private readonly bookingSettlement: BookingSettlementService,
    private readonly topUpSettlement: TopUpSettlementService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Optional() @Inject(ORDER_PAYMENT_TARGET) private readonly orders?: OrderPaymentTarget,
  ) {}

  callback(query: unknown, source: 'ipn' | 'return'): Promise<SettlementResult> {
    const { result, signatureValid, payload } = this.provider.verifyCallback(query, source);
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
      if (!result) return { outcome: 'malformed' };
      if (!signatureValid) return { outcome: 'bad_signature' };
      return this.settle(result, source, tx, eventId);
    });
  }

  // HC-128: provider đã kiểm chữ ký và mã tham chiếu. Chỉ hai kết quả này được vào luồng tiền.
  reconcile(txnRef: string, { code, ...result }: Extract<GatewayQueryResult, { amount: number }>) {
    return this.prisma.$transaction((tx) =>
      this.settle({ ...result, txnRef, responseCode: code }, 'reconcile', tx),
    );
  }

  private async settle(
    result: GatewayResult,
    source: Source,
    tx: DbClient,
    eventId?: string,
  ): Promise<SettlementResult> {
    // HC-105: phương thức CASH nằm ngoài cả tra cứu IPN và quyết định của cổng.
    const provider = this.provider.name;
    const found = await this.payments.findGatewayByReference(result.txnRef, provider, tx);
    // Khóa booking trước payment như luồng tạo. IPN lặp và khách mở lượt mới phải đợi nhau;
    // sau đó đọc lại payment dưới khóa để thấy cả thay đổi từ job hết hạn.
    const booking = found ? await this.bookings.getWorkflowContext(found.bookingId, tx) : null;
    const payment = found ? await this.payments.lockById(found.id, tx) : null;
    if (payment && eventId) await this.payments.linkCallback(eventId, payment.id, tx);
    const topUp = found ? null : await this.payments.lockTopUp(result.txnRef, provider, tx);
    const order = found || topUp ? null : await this.orders?.lock(result.txnRef, provider, tx);
    const row = payment ?? topUp ?? order;
    if (!row) return { outcome: 'not_found' };
    const now = new Date();
    // Đơn đã nhả hàng vẫn phải ghi thu và hoàn khi cổng báo thành công muộn.
    const closed = order && (order.status === 'CANCELLED' || order.status === 'FAILED');
    const decision = decideSettlement(closed ? { ...row, status: 'EXPIRED' } : row, result, now);
    const target = payment
      ? { bookingId: payment.bookingId, debtId: payment.debtId }
      : topUp
        ? ('top-up' as const)
        : { orderId: order!.orderId };

    // PAY-7: giữ đúng số tiền cổng báo để admin kiểm tra, không dùng số này ghi sổ.
    const mismatch = async (kind: PaymentMismatchDetail['kind']): Promise<SettlementResult> => {
      await this.payments.recordMismatch(
        {
          kind,
          targetId: row.id,
          targetType: topUp ? 'TOP_UP' : order ? 'ORDER_PAYMENT' : 'PAYMENT',
          expectedAmount: row.amount,
          receivedAmount: result.amount,
          provider,
          providerTransactionNo: result.providerTxnNo,
          source,
        },
        tx,
      );
      return { outcome: mismatchOutcomes[kind], target };
    };
    if (decision.kind === 'mismatch') return mismatch(decision.mismatch);
    if (decision.kind === 'ignored') return { outcome: 'ignored', target, status: row.status };

    // Service đích áp kết quả ngay trong transaction để các bút toán và sự kiện cùng commit.
    if (payment && booking) {
      const applied = await this.bookingSettlement.apply(
        payment,
        booking.customerId,
        result,
        decision.status,
        now,
        tx,
      );
      if (applied === 'double_payment') return mismatch('DOUBLE_PAYMENT');
    } else if (topUp) {
      await this.topUpSettlement.apply(topUp, result, decision.status, now, tx);
    } else if (order) {
      await this.orders!.apply(order.id, result, decision.status, tx);
    }
    return { outcome: 'applied', target, status: decision.status };
  }
}
