/**
 * Hợp đồng job hết hạn phiếu theo spec §10.
 * Listener đặt hẹn và processor kiểm cùng schema khi nhận.
 */
import { z } from 'zod';
import { defineJob } from '../../../infra/queue';

export const reportExpirySchema = z
  .object({ listingId: z.uuid(), inspectionId: z.uuid() })
  .strict();

export const REPORT_EXPIRY = defineJob({
  queueName: 'resale',
  name: 'resale.report-expire',
  schema: reportExpirySchema,
});
