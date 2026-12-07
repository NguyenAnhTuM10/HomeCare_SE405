/**
 * Hợp đồng job HC-105 dùng chung cho CashCollectedListener và CashAutoConfirmProcessor.
 * Mỗi processor có queue riêng theo HC-86 để job tiền mặt không đến handler hết hạn cổng.
 */
import { z } from 'zod';
import { defineJob } from '../../../infra/queue';

export const cashAutoConfirmJobSchema = z.object({ paymentId: z.uuid() }).strict();

export const CASH_AUTO_CONFIRM = defineJob({
  queueName: 'payments-cash',
  name: 'payment.cash_auto_confirm',
  schema: cashAutoConfirmJobSchema,
});
