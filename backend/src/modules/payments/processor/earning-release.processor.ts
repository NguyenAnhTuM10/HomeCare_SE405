/**
 * Layer processor HC-57: nối job 24 giờ với EarningService theo ADR-0009 mục 3.
 * WorkerHost nạp processor từ PaymentsWorkerModule, cùng Policy giải ngân với API.
 */
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { IdempotentProcessor } from '../../../infra/queue';
import { EarningService } from '../service/earning.service';
import { EARNING_RELEASE, earningReleaseJobSchema } from './earning-release.job';

@Injectable()
// [GoF: Template Method] HC-86 giữ chung kiểm payload, metric và retry; lớp này chỉ gọi lệnh giải ngân.
export class EarningReleaseProcessor extends IdempotentProcessor<typeof earningReleaseJobSchema> {
  readonly queueName = EARNING_RELEASE.queueName;
  readonly schema = earningReleaseJobSchema;

  constructor(private readonly earnings: EarningService) {
    super();
  }

  protected handle({ entryId }: z.output<typeof earningReleaseJobSchema>): Promise<void> {
    return this.earnings.releaseDue(entryId);
  }
}
