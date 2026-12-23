/**
 * Layer processor: nhận job hết hạn phiếu theo spec §10.
 * WorkerHost chuyển job hợp lệ tới service để kiểm và đổi trạng thái dưới khóa.
 * Spring: gần với một tác vụ hẹn giờ của TaskScheduler, nhưng lịch hẹn lưu ở Redis. Đường đi: hàng đợi → đây →
 * ReportExpiryService.
 */
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { IdempotentProcessor } from '../../../infra/queue';
import { ReportExpiryService } from '../service/report-expiry.service';
import { REPORT_EXPIRY, reportExpirySchema } from './report-expiry.job';

@Injectable()
// [GoF: Template Method] Dùng khung worker chung để kiểm payload, đo và thử lại.
export class ReportExpiryProcessor extends IdempotentProcessor<typeof reportExpirySchema> {
  readonly queueName = REPORT_EXPIRY.queueName;
  readonly schema = reportExpirySchema;

  constructor(private readonly expiry: ReportExpiryService) {
    super();
  }

  protected handle({ listingId, inspectionId }: z.output<typeof reportExpirySchema>) {
    return this.expiry.expire(listingId, inspectionId);
  }
}
