import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { IdempotentProcessor } from '../../infra/queue';
import { DEMO_PING, demoPingSchema } from './demo-ping.job';

/** Reference processor: logs the ping and which process handled it (proves only the worker runs jobs). */
@Injectable()
export class DemoPingProcessor extends IdempotentProcessor<typeof demoPingSchema> {
  readonly queueName = DEMO_PING.queueName;
  readonly schema = demoPingSchema;

  protected handle(data: z.output<typeof demoPingSchema>): Promise<void> {
    this.logger.log({ message: data.message, requestedBy: data.requestedBy }, 'demo.ping handled');
    return Promise.resolve();
  }
}
