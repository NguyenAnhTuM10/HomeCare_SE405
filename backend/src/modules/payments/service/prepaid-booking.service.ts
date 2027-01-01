/**
 * Lịch khách đã trả qua app khi việc chưa xong. Tiền nằm ở HomeCare tới khi lịch kết thúc, nên có đúng hai ngả:
 * làm xong thì ghi thu nhập cho thợ như mọi lịch trả qua app; hủy thì trừ phí hủy muộn (nếu có) rồi trả về Ví.
 */
import { Injectable } from '@nestjs/common';
import type { PaymentSucceeded } from '@homecare/shared';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { BookingQueryService } from '../../booking';
import { walletRefundReference } from '../domain/refund.policy';
import { PaymentRepository } from '../repository/payment.repository';
import { RefundRepository } from '../repository/refund.repository';
import { DebtCollectionService } from './debt-collection.service';
import { RefundCompletionService } from './refund-completion.service';

/** Một lịch chỉ hoàn vì hủy một lần; khóa này cùng khóa dòng thanh toán chặn sự kiện phát lại. */
const CANCEL_KEY = 'booking-cancelled';

@Injectable()
export class PrepaidBookingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingQueryService,
    private readonly payments: PaymentRepository,
    private readonly refunds: RefundRepository,
    private readonly completion: RefundCompletionService,
    private readonly debts: DebtCollectionService,
  ) {}

  /** Khoản thu để ghi thu nhập thợ. 24 giờ chờ tính từ lúc xong việc, không phải từ lúc khách trả. */
  async earned(bookingId: string, completedAt: Date): Promise<PaymentSucceeded | null> {
    const payment = await this.payments.findPrepaid(bookingId);
    return (
      payment && {
        paymentId: payment.id,
        bookingId,
        amount: payment.amount,
        paidAt: completedAt.toISOString(),
      }
    );
  }

  /** Gọi từ sự kiện hủy lịch, hoặc ngay trong lúc ghi nhận khoản tiền tới sau khi lịch đã hủy. */
  async refundCancelled(bookingId: string, tx?: DbClient): Promise<void> {
    if (!tx) return this.prisma.$transaction((next) => this.refundCancelled(bookingId, next));
    // Khóa booking trước payment như mọi đường tiền khác (ADR-0009).
    const booking = await this.bookings.getWorkflowContext(bookingId, tx);
    const found = await this.payments.findPrepaid(bookingId, tx);
    const payment = found && (await this.payments.lockById(found.id, tx));
    if (!payment || booking.status !== 'CANCELLED') return;
    if (await this.refunds.findByKey(payment.id, CANCEL_KEY, tx)) return;

    const kept = await this.debts.settleFeeFromPrepaid(payment, new Date(), tx);
    const refunded = await this.refunds.sum(
      payment.id,
      { status: { in: ['PENDING', 'SUCCEEDED'] } },
      tx,
    );
    const amount = payment.amount - refunded - kept;
    if (amount <= 0) return;
    const refund = await this.refunds.reserve(
      {
        paymentId: payment.id,
        idempotencyKey: CANCEL_KEY,
        amount,
        reason: kept ? 'Hủy lịch đã trả trước, đã trừ phí hủy' : 'Hủy lịch đã trả trước',
        // Chưa có thu nhập nào ghi cho thợ nên không có gì để thu hồi.
        recoverTechnician: false,
        toWallet: true,
      },
      tx,
    );
    await this.completion.complete(
      { payment, refund, customerId: booking.customerId, bookingCode: booking.code },
      walletRefundReference(refund.id),
      tx,
    );
  }
}
