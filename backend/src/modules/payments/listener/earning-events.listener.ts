/**
 * Layer listener HC-57: nhận thanh toán và khiếu nại đã commit từ OutboxRelay.
 * Chuyển sự kiện cho EarningService; sau khi ghi bút toán thì đặt job HC-86.
 */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  bookingStatusChangedSchema,
  disputeOpenedSchema,
  disputeResolvedSchema,
  paymentCancellationFeeConfirmedSchema,
  paymentCashConfirmedSchema,
  paymentSucceededSchema,
} from '@homecare/shared';
import type { Queue } from 'bullmq';
import { enqueue, InjectQueue, jobIdOf } from '../../../infra/queue';
import { EARNING_RELEASE } from '../processor/earning-release.job';
import { EarningService } from '../service/earning.service';
import { PrepaidBookingService } from '../service/prepaid-booking.service';

@Injectable()
export class EarningEventsListener {
  constructor(
    private readonly earnings: EarningService,
    @InjectQueue(EARNING_RELEASE.queueName) private readonly queue: Queue,
    private readonly prepaid: PrepaidBookingService,
  ) {}

  /** Lịch khách trả từ trước vừa kết thúc: xong thì ghi thu nhập cho thợ, hủy thì hoàn về Ví. */
  @OnEvent('booking.status_changed', { suppressErrors: false })
  async onPrepaidBookingClosed(payload: unknown): Promise<void> {
    const { bookingId, to, prepaid } = bookingStatusChangedSchema.parse(payload);
    if (!prepaid) return;
    if (to === 'CANCELLED') return this.prepaid.refundCancelled(bookingId);
    const payment = await this.prepaid.earned(bookingId, new Date());
    if (payment) await this.onPaymentSucceeded(payment);
  }

  // [GoF: Observer] Bên thanh toán chỉ phát sự kiện theo quy tắc 1. Ghi xong mới đặt job;
  // nếu Redis lỗi, relay phát lại cùng source_key và jobId để tiếp tục từ bút toán đã commit.
  @OnEvent('payment.succeeded', { suppressErrors: false })
  async onPaymentSucceeded(payload: unknown): Promise<void> {
    const entry = await this.earnings.recordPayment(paymentSucceededSchema.parse(payload));
    if (entry.status === 'AVAILABLE') return;

    await enqueue(
      this.queue,
      EARNING_RELEASE,
      { entryId: entry.id },
      {
        jobId: jobIdOf(EARNING_RELEASE.name, entry.id),
        delay: Math.max(0, entry.availableAt.getTime() - Date.now()),
      },
    );
  }

  // Phát lại khoản tiền mặt từ worker cũ vẫn dùng chung source_key với xác nhận đồng bộ.
  @OnEvent('payment.cash_confirmed', { suppressErrors: false })
  async onCashConfirmed(payload: unknown): Promise<void> {
    await this.earnings.recordCash(paymentCashConfirmedSchema.parse(payload));
  }

  @OnEvent('payment.cancellation_fee_confirmed', { suppressErrors: false })
  async onCancellationFeeConfirmed(payload: unknown): Promise<void> {
    await this.earnings.recordCancellationFee(paymentCancellationFeeConfirmedSchema.parse(payload));
  }

  // [GoF: Observer] HC-63 phát hai sự kiện qua Outbox; payments không gọi service của support.
  @OnEvent('dispute.opened', { suppressErrors: false })
  async onDisputeOpened(payload: unknown): Promise<void> {
    const { bookingId, disputeId } = disputeOpenedSchema.parse(payload);
    await this.earnings.holdForDispute(bookingId, disputeId);
  }

  @OnEvent('dispute.resolved', { suppressErrors: false })
  async onDisputeResolved(payload: unknown): Promise<void> {
    const { bookingId, disputeId, occurredAt } = disputeResolvedSchema.parse(payload);
    await this.earnings.resolveDispute(bookingId, disputeId, occurredAt);
  }
}
