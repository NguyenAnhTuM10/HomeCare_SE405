/**
 * Layer listener HC-36: OutboxRelay gọi sau commit để đặt job hết hạn của mỗi payment.
 * Queue Redis lưu job trì hoãn và PaymentExpiryProcessor thực thi khi đến hạn.
 */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { paymentCreatedSchema } from '@homecare/shared';
import type { Queue } from 'bullmq';
import { enqueue, InjectQueue, jobIdOf } from '../../../infra/queue';
import { PAYMENT_EXPIRY } from '../processor/payment-expiry.job';

@Injectable()
export class PaymentCreatedListener {
  constructor(@InjectQueue(PAYMENT_EXPIRY.queueName) private readonly queue: Queue) {}

  // Outbox chạy ít nhất một lần: định danh theo payment để lần phát lại không đặt thêm job.
  @OnEvent('payment.created', { suppressErrors: false })
  async scheduleExpiry(payload: unknown): Promise<void> {
    const { paymentId, expiresAt } = paymentCreatedSchema.parse(payload);
    await enqueue(
      this.queue,
      PAYMENT_EXPIRY,
      { paymentId },
      {
        jobId: jobIdOf(PAYMENT_EXPIRY.name, paymentId),
        delay: Math.max(0, Date.parse(expiresAt) - Date.now()),
      },
    );
  }
}
