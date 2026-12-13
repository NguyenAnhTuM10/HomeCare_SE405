import { z } from 'zod';

// Admin gửi phiên bản đang xem. Server tính lại số tiền khả dụng khi xác nhận.
export const markPayoutTransferredSchema = z
  .object({
    weekStart: z.iso.date(),
    balanceRevision: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

export interface PayoutCandidate {
  technicianId: string;
  amount: number;
  balanceRevision: string;
}

export const payoutTransferredSchema = z
  .object({
    entryId: z.uuid(),
    technicianId: z.uuid(),
    weekStart: z.iso.date(),
    amount: z.number().int().positive(),
    transferredAt: z.iso.datetime(),
  })
  .strict();

export type PayoutTransferred = z.output<typeof payoutTransferredSchema>;

export interface WeeklyPayouts {
  weekStart: string;
  eligible: PayoutCandidate[];
  transferred: PayoutTransferred[];
}
