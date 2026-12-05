/**
 * Khai báo job `demo.ping` của module ví dụ (HC-86, PR #38): tên queue, tên job, schema payload.
 * Controller (enqueue) và processor (xử lý) cùng dùng hợp đồng này.
 */
import { z } from 'zod';
import { defineJob } from '../../infra/queue';

export const DEMO_QUEUE = 'demo';

/** Payload of `demo.ping`. `.strict()` like every schema that crosses a trust boundary. */
export const demoPingSchema = z
  .object({
    message: z.string().min(1).max(200),
    requestedBy: z.uuid(),
  })
  .strict();

export const DEMO_PING = defineJob({
  queueName: DEMO_QUEUE,
  name: 'demo.ping',
  schema: demoPingSchema,
});
