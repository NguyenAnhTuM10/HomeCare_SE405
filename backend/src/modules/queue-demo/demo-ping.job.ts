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
