/**
 * Hợp đồng job tự từ chối báo giá sửa sau 15 phút (spec §6.2, §10).
 */
import { z } from 'zod';
import { defineJob } from '../../../infra/queue';

export const repairQuoteExpirySchema = z
  .object({ bookingId: z.uuid(), quoteId: z.uuid() })
  .strict();

export const REPAIR_QUOTE_EXPIRY = defineJob({
  // Hàng đợi riêng vì mỗi processor nhận trọn một hàng đợi.
  queueName: 'resale-repair-quotes',
  name: 'resale.repair-quote-expire',
  schema: repairQuoteExpirySchema,
});
