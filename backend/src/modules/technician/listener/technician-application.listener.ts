/**
 * Layer listener: nhận quyết định đơn KTV từ outbox rồi xếp job gửi thư (spec đơn KTV §2).
 * Không gửi thư ngay ở đây: relay phát sự kiện trong một transaction chung cho cả lô, máy chủ thư chậm sẽ
 * làm hết hạn transaction đó và cả lô bị giao lại.
 */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { enqueue, InjectQueue, jobIdOf } from '../../../infra/queue';
import { APPLICATION_MAIL, applicationMailSchema } from '../processor/application-mail.job';

@Injectable()
export class TechnicianApplicationListener {
  constructor(@InjectQueue(APPLICATION_MAIL.queueName) private readonly queue: Queue) {}

  @OnEvent('technician.application_decided', { suppressErrors: false })
  async onDecided(payload: unknown): Promise<void> {
    const { applicationId } = applicationMailSchema.parse(payload);
    // Đơn chỉ được quyết một lần nên mã đơn đủ làm khóa: sự kiện giao lại không tạo thư thứ hai.
    await enqueue(
      this.queue,
      APPLICATION_MAIL,
      { applicationId },
      { jobId: jobIdOf(APPLICATION_MAIL.name, applicationId) },
    );
  }
}
