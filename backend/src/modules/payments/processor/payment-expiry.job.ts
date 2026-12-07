/**
 * Hợp đồng job nền HC-36 dùng chung giữa listener Outbox và processor.
 * Queue HC-86 kiểm tra schema khi thêm job và khi worker nhận job.
 */
import { z } from 'zod';
import { defineJob } from '../../../infra/queue';

export const paymentExpirySchema = z.object({ paymentId: z.uuid() }).strict();

export const PAYMENT_EXPIRY = defineJob({
  queueName: 'payments',
  name: 'payment.expire',
  schema: paymentExpirySchema,
});
