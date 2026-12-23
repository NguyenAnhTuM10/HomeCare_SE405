/**
 * Layer listener, chỉ ở worker: hẹn giờ tự từ chối cho báo giá của lịch kiểm định (spec §6.2, §10).
 * Báo giá của dịch vụ sửa chữa thường không có phiếu kiểm định nên được bỏ qua.
 * Spring: gần với @TransactionalEventListener(AFTER_COMMIT). Đường đi: outbox → đây → hàng đợi →
 * RepairQuoteExpiryProcessor.
 */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { z } from 'zod';
import { enqueue, InjectQueue, jobIdOf } from '../../../infra/queue';
import { RepairQuoteService } from '../../booking';
import { REPAIR_QUOTE_EXPIRY } from '../processor/repair-quote-expiry.job';
import { ResaleRepository } from '../repository/resale.repository';

const proposed = z.object({ bookingId: z.uuid(), quoteId: z.uuid() });

@Injectable()
export class QuoteProposedListener {
  constructor(
    @InjectQueue(REPAIR_QUOTE_EXPIRY.queueName) private readonly queue: Queue,
    private readonly resale: ResaleRepository,
    private readonly quotes: RepairQuoteService,
  ) {}

  @OnEvent('booking.quote_proposed', { suppressErrors: false })
  async schedule(payload: unknown): Promise<void> {
    const { bookingId, quoteId } = proposed.parse(payload);
    if (!(await this.resale.findInspection(bookingId))) return;
    // §10: lấy thời gian còn lại để outbox giao trễ không kéo dài hạn duyệt.
    const secondsLeft = await this.quotes.getPendingQuoteSecondsLeft(bookingId, quoteId);
    if (secondsLeft === null) return;
    await enqueue(
      this.queue,
      REPAIR_QUOTE_EXPIRY,
      { bookingId, quoteId },
      {
        jobId: jobIdOf(REPAIR_QUOTE_EXPIRY.name, quoteId),
        delay: secondsLeft * 1_000,
      },
    );
  }
}
