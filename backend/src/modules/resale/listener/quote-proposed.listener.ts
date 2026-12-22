/**
 * Layer listener, chỉ ở worker: hẹn giờ tự từ chối cho báo giá của lịch kiểm định (spec §6.2, §10).
 * Báo giá của dịch vụ sửa chữa thường không có phiếu kiểm định nên được bỏ qua.
 */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { INSPECTION_QUOTE_TTL_MIN } from '@homecare/shared';
import type { Queue } from 'bullmq';
import { z } from 'zod';
import { enqueue, InjectQueue, jobIdOf } from '../../../infra/queue';
import { REPAIR_QUOTE_EXPIRY } from '../processor/repair-quote-expiry.job';
import { ResaleRepository } from '../repository/resale.repository';

const proposed = z.object({ bookingId: z.uuid(), quoteId: z.uuid() });

@Injectable()
export class QuoteProposedListener {
  constructor(
    @InjectQueue(REPAIR_QUOTE_EXPIRY.queueName) private readonly queue: Queue,
    private readonly resale: ResaleRepository,
  ) {}

  @OnEvent('booking.quote_proposed', { suppressErrors: false })
  async schedule(payload: unknown): Promise<void> {
    const { bookingId, quoteId } = proposed.parse(payload);
    if (!(await this.resale.findInspection(bookingId))) return;
    // Hẹn từ lúc nhận sự kiện, trễ hơn hạn thật vài giây; lúc đó `expirePending` chắc chắn thấy đã quá hạn.
    await enqueue(
      this.queue,
      REPAIR_QUOTE_EXPIRY,
      { bookingId, quoteId },
      {
        jobId: jobIdOf(REPAIR_QUOTE_EXPIRY.name, quoteId),
        delay: INSPECTION_QUOTE_TTL_MIN * 60_000,
      },
    );
  }
}
