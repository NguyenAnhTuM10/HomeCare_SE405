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
    // WALLET: tiền vào Ví trong app của khách, không đi qua cổng (docs/specs/wallet.md).
    destination: z.enum(['GATEWAY', 'VOUCHER', 'BANK_TRANSFER', 'WALLET']),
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

// HC-127: bỏ nhận xử lý mở lại đường hoàn qua cổng nên phải có lý do. `claimedAt` là giờ nhận admin đang thấy:
// lệnh bỏ nhận gửi lại muộn không được xóa lượt nhận của người đến sau.
export const releaseManualRefundSchema = z
  .object({ note: reason, claimedAt: z.iso.datetime() })
  .strict();
export type ReleaseManualRefund = z.output<typeof releaseManualRefundSchema>;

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
    // HC-127: admin đang chuyển khoản tay cho khoản này. Có giá trị thì đường hoàn qua cổng bị khóa.
    manualClaim: z.object({ adminId: z.uuid(), claimedAt: z.iso.datetime() }).strict().nullable(),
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
