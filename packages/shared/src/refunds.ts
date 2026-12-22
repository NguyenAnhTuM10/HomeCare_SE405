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
    destination: z.enum(['GATEWAY', 'VOUCHER']),
  })
  .strict();

export const refundSucceededSchema = refundResultSchema.extend({
  customerId: z.uuid(),
  disputeId: z.uuid().nullable(),
  // Đã hoàn đủ số khách trả, cộng dồn mọi lần hoàn. Sự kiện cũ chưa có trường này coi như chưa hoàn đủ.
  fullyRefunded: z.boolean().default(false),
});

export type RefundResult = z.output<typeof refundResultSchema>;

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

// Hợp đồng riêng của cổng thử, dùng VND × 100 theo quy ước VNPay.
const sandboxAmount = z
  .string()
  .regex(/^[1-9]\d{0,9}00$/)
  .refine((value) => Number(value) / 100 <= 2_147_483_647);

export const SANDBOX_REFUND_PATH = '/api/refunds';
export const sandboxRefundRequestSchema = z
  .object({
    vnp_Command: z.literal('refund'),
    vnp_TmnCode: z.string().regex(/^[a-z0-9]{8}$/i),
    vnp_TxnRef: z.string().regex(/^[A-Z0-9]{1,25}$/),
    vnp_TransactionNo: z.string().regex(/^\d{1,20}$/),
    vnp_RequestId: z.uuid(),
    vnp_Amount: sandboxAmount,
    vnp_PaidAmount: sandboxAmount,
    vnp_SecureHash: z.string().regex(/^[a-f0-9]{128}$/i),
  })
  .strict();
// Phản hồi từ chối của cổng thử khi khoản hoàn vượt phần còn lại (không có chữ ký, không ghi nhận gì).
export const sandboxRefundRejectionSchema = z
  .object({ vnp_ResponseCode: z.literal('04') })
  .strict();
export const sandboxRefundSuccessSchema = z
  .object({
    vnp_ResponseCode: z.literal('00'),
    vnp_TxnRef: z.string(),
    vnp_RequestId: z.uuid(),
    vnp_Amount: z.string(),
    vnp_RefundRef: z.uuid(),
    vnp_SecureHash: z.string().regex(/^[a-f0-9]{128}$/i),
  })
  .strict();
