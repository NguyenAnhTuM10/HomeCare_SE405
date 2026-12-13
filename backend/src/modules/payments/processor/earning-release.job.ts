/**
 * Hợp đồng job HC-57 giữa listener ghi thu nhập và processor giải ngân.
 * HC-86 dùng queue riêng và kiểm payload ở cả producer lẫn worker.
 */
import { z } from 'zod';
import { defineJob } from '../../../infra/queue';

export const earningReleaseJobSchema = z.object({ entryId: z.uuid() }).strict();

export const EARNING_RELEASE = defineJob({
  queueName: 'payments-earnings',
  name: 'ledger.release_earning',
  schema: earningReleaseJobSchema,
});
