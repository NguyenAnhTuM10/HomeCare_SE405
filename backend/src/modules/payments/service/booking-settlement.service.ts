/**
 * Layer service HC-36/HC-106: áp kết quả đã quyết định của cổng lên một lượt trả tiền lịch hoặc trả nợ.
 * PaymentSettlementService gọi trong transaction đã khóa booking rồi payment (ADR-0009). Không tự mở transaction.
 */
import { paymentSucceededSchema, type BookingStatus } from '@homecare/shared';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../../common/audit/audit.service';
import { OutboxService } from '../../../common/outbox/outbox.service';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { Payment } from '../../../generated/prisma/client';
import { BookingQueryService, BookingTransitionService } from '../../booking';
import type { GatewayResult } from '../domain/gateway-result';
import type { FinalStatus } from '../domain/settlement.policy';
import { PaymentRepository } from '../repository/payment.repository';
import { DebtCollectionService } from './debt-collection.service';
import { PrepaidBookingService } from './prepaid-booking.service';

@Injectable()
export class BookingSettlementService {
  constructor(
    private readonly payments: PaymentRepository,
    private readonly bookings: BookingQueryService,
    private readonly transitions: BookingTransitionService,
    private readonly debts: DebtCollectionService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly prepaid: PrepaidBookingService,
  ) {}

  // Trả `double_payment` khi lịch hoặc khoản nợ đã được trả bằng khoản khác: khi đó KHÔNG ghi gì ở đây.
  async apply(
    payment: Payment,
    customerId: string,
    result: GatewayResult,
    status: FinalStatus,
    now: Date,
    tx: DbClient,
  ): Promise<'applied' | 'double_payment'> {
    // ADR-0009: cùng khóa booking với thu tiền mặt. Chỉ lượt đầu được tất toán và phát event.
    let complete = false;
    let booking: BookingStatus | undefined;
    if (status === 'SUCCEEDED') {
      const context = await this.bookings.getPaymentContext(payment.bookingId, customerId, tx);
      if (context.paymentStatus === 'PAID') return 'double_payment';
      booking = context.status;
      const debt = await this.debts.settlePayment(payment, now, tx);
      if (debt === 'duplicate') return 'double_payment';
      complete = debt === 'complete';
    }
    const early = complete && booking !== 'WORK_DONE';
    await this.applyPayment(payment, result, status, complete && !early, now, tx);
    if (early) await this.confirmEarly(payment, booking === 'CANCELLED', tx);
    return 'applied';
  }

  private async applyPayment(
    payment: Payment,
    result: GatewayResult,
    status: FinalStatus,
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
        ...(succeeded ? { paidAt: now, providerTxnNo: result.providerTxnNo } : {}),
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
          metadata: { bookingId: payment.bookingId, responseCode: result.responseCode },
        },
        tx,
      );
    }
  }

  /**
   * Tiền tới khi thợ chưa làm xong. Lịch còn chạy thì chỉ đánh dấu đã trả, thu nhập của thợ ghi khi lịch hoàn tất. Lịch
   * đã hủy trong lúc khách đang ở trang thanh toán thì trả lại ngay, trong cùng giao dịch ghi nhận khoản thu.
   */
  private async confirmEarly({ bookingId }: Payment, cancelled: boolean, tx: DbClient) {
    if (cancelled) await this.prepaid.refundCancelled(bookingId, tx);
    else await this.transitions.markPrepaid(bookingId, tx);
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
