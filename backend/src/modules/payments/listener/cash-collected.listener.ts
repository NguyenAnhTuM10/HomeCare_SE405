/**
 * Layer listener HC-105: nhận payment.cash_collected đã commit từ OutboxRelay và đặt job Redis.
 * CashAutoConfirmProcessor dùng mốc 24 giờ tính từ lúc KTV báo đã thu theo PAY-6.
 */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { paymentCashCollectedSchema } from '@homecare/shared';
import type { Queue } from 'bullmq';
import { enqueue, InjectQueue, jobIdOf } from '../../../infra/queue';
import { CASH_AUTO_CONFIRM } from '../processor/cash-auto-confirm.job';

@Injectable()
export class CashCollectedListener {
  constructor(@InjectQueue(CASH_AUTO_CONFIRM.queueName) private readonly queue: Queue) {}

  // [GoF: Observer] OutboxRelay chỉ phát sự kiện. Listener đặt job theo paymentId để lần phát lại
  // không đặt thêm job, và dùng hạn tuyệt đối để sự cố Redis không kéo dài thời gian chờ khách.
  @OnEvent('payment.cash_collected', { suppressErrors: false })
  async scheduleAutoConfirm(payload: unknown): Promise<void> {
    const { paymentId, autoConfirmAt } = paymentCashCollectedSchema.parse(payload);
    await enqueue(
      this.queue,
      CASH_AUTO_CONFIRM,
      { paymentId },
      {
        jobId: jobIdOf(CASH_AUTO_CONFIRM.name, paymentId),
        delay: Math.max(0, Date.parse(autoConfirmAt) - Date.now()),
      },
    );
  }
}
