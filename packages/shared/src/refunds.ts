import { z } from 'zod';

const amount = z.number().int().positive().max(2_147_483_647);
const reason = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((value) => !value.includes('\0'));

export const createRefundSchema = z
  .object({
    bookingId: z.uuid(),
    amount,
    reason,
    recoverTechnician: z.boolean().optional(),
  })
  .strict();

export const refundDecisionSchema = createRefundSchema.extend({ disputeId: z.uuid().optional() });

const refundFields = {
  refundId: z.uuid(),
  paymentId: z.uuid(),
  bookingId: z.uuid(),
  amount,
  succeededAt: z.iso.datetime(),
  voucherCode: z.string().nullable(),
};

export const refundResultSchema = z
  .object({
    ...refundFields,
    // HC-127: BANK_TRANSFER là khoản admin tự chuyển khoản trả khách khi cổng không xác nhận.
    destination: z.enum(['GATEWAY', 'VOUCHER', 'BANK_TRANSFER']),
  })
  .strict();

export const refundSucceededSchema = refundResultSchema.extend({
  customerId: z.uuid(),
  disputeId: z.uuid().nullable(),
  // Đã hoàn đủ số khách trả, cộng dồn mọi lần hoàn. Sự kiện cũ chưa có trường này coi như chưa hoàn đủ.
  fullyRefunded: z.boolean().default(false),
});

export type RefundResult = z.output<typeof refundResultSchema>;

// HC-127: client chỉ gửi mã chuyển khoản và lý do. Số tiền lấy từ khoản hoàn đã lưu.
export const confirmManualRefundSchema = z
  .object({
    reference: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._-]{4,64}$/),
    note: reason,
  })
  .strict();
export type ConfirmManualRefund = z.output<typeof confirmManualRefundSchema>;

export const pendingRefundSchema = z
  .object({
    refundId: z.uuid(),
    paymentId: z.uuid(),
    bookingId: z.uuid(),
    amount,
    reason: z.string(),
    provider: z.string(),
    providerTransactionNo: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .strict();
export type PendingRefund = z.output<typeof pendingRefundSchema>;

// HC-62: cổng từ chối dứt khoát thì khoản hoàn đóng ở FAILED, không còn chiếm hạn mức.
export const refundFailedSchema = z
  .object({
    refundId: z.uuid(),
    paymentId: z.uuid(),
    bookingId: z.uuid(),
    amount,
    disputeId: z.uuid().nullable(),
  })
  .strict();
