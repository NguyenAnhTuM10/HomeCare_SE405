/**
 * Processor mẫu cho `demo.ping` (HC-86, PR #38): chỉ ghi log. Việc nó chạy trong log của container
 * worker (và không bao giờ ở container api) chính là bằng chứng "chỉ worker xử lý job".
 */
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { IdempotentProcessor } from '../../infra/queue';
import { DEMO_PING, demoPingSchema } from './demo-ping.job';

/** Reference processor: logs the ping and which process handled it (proves only the worker runs jobs). */
@Injectable()
export class DemoPingProcessor extends IdempotentProcessor<typeof demoPingSchema> {
  readonly queueName = DEMO_PING.queueName;
  readonly schema = demoPingSchema;

  // Chỉ log nên tự nhiên idempotent (chạy lại không đổi trạng thái nào). Processor thật phải kiểm tra
  // trạng thái nghiệp vụ trước khi làm.
  protected handle(data: z.output<typeof demoPingSchema>): Promise<void> {
    this.logger.log({ message: data.message, requestedBy: data.requestedBy }, 'demo.ping handled');
    return Promise.resolve();
  }
}
