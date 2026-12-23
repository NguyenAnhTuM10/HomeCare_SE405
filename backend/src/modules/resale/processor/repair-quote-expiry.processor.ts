/**
 * Layer processor: tới hạn thì nhờ `booking` tự từ chối báo giá còn đang chờ (spec §6.2).
 * `expirePending` kiểm dưới khóa booking nên chạy sớm, chạy lặp hay chạy sau khi khách đã trả lời đều vô hại.
 * Spring: gần với một tác vụ hẹn giờ của TaskScheduler, nhưng lịch hẹn lưu ở Redis. Đường đi: hàng đợi → đây →
 * RepairQuoteService của `booking`.
 */
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { IdempotentProcessor } from '../../../infra/queue';
import { RepairQuoteService } from '../../booking';
import { REPAIR_QUOTE_EXPIRY, repairQuoteExpirySchema } from './repair-quote-expiry.job';

@Injectable()
// [GoF: Template Method] Dùng khung worker chung để kiểm payload, đo và thử lại.
export class RepairQuoteExpiryProcessor extends IdempotentProcessor<
  typeof repairQuoteExpirySchema
> {
  readonly queueName = REPAIR_QUOTE_EXPIRY.queueName;
  readonly schema = repairQuoteExpirySchema;

  constructor(private readonly quotes: RepairQuoteService) {
    super();
  }

  protected async handle({ bookingId, quoteId }: z.output<typeof repairQuoteExpirySchema>) {
    await this.quotes.expirePending(bookingId, quoteId, new Date());
  }
}
