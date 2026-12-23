/**
 * HC-61: hợp đồng đọc dữ liệu đối soát cho admin (giao dịch, IPN, hoàn tiền, sổ cái, chi trả tuần).
 * Mọi route chỉ đọc; thay đổi số tiền chỉ đi qua hoàn tiền hoặc bút toán sổ cái có lý do + audit.
 */
import { z } from 'zod';

const pageFields = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const adminPaymentStatusSchema = z.enum([
  'PENDING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
  'EXPIRED',
  'REFUNDED',
]);
export const adminPaymentMethodSchema = z.enum(['GATEWAY', 'CASH']);
export const adminRefundStatusSchema = z.enum(['PENDING', 'SUCCEEDED', 'FAILED']);
export const adminLedgerStatusSchema = z.enum(['PENDING', 'AVAILABLE', 'HELD']);
export const adminLedgerKindSchema = z.enum([
  'EARNING',
  'REFUND_RECOVERY',
  'CASH_SETTLEMENT',
  'CANCELLATION_FEE',
  'PAYOUT',
  'TOP_UP',
]);

export const adminPaymentsQuerySchema = z
  .object({
    status: adminPaymentStatusSchema.optional(),
    method: adminPaymentMethodSchema.optional(),
    ...pageFields,
  })
  .strict();
export type AdminPaymentsQuery = z.output<typeof adminPaymentsQuerySchema>;

export const adminPaymentEventsQuerySchema = z
  .object({
    paymentId: z.uuid().optional(),
    signatureValid: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
    ...pageFields,
  })
  .strict();
export type AdminPaymentEventsQuery = z.output<typeof adminPaymentEventsQuerySchema>;

export const adminRefundsQuerySchema = z
  .object({
    status: adminRefundStatusSchema.optional(),
    paymentId: z.uuid().optional(),
    ...pageFields,
  })
  .strict();
export type AdminRefundsQuery = z.output<typeof adminRefundsQuerySchema>;

export const adminLedgerQuerySchema = z
  .object({
    technicianId: z.uuid().optional(),
    status: adminLedgerStatusSchema.optional(),
    kind: adminLedgerKindSchema.optional(),
    ...pageFields,
  })
  .strict();
export type AdminLedgerQuery = z.output<typeof adminLedgerQuerySchema>;

export interface AdminPage<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface AdminPaymentItem {
  id: string;
  bookingId: string;
  debtId: string | null;
  amount: number;
  currency: string;
  method: 'GATEWAY' | 'CASH';
  provider: string;
  status: string;
  txnRef: string;
  providerTxnNo: string | null;
  paidAt: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface AdminPaymentEventItem {
  id: string;
  paymentId: string | null;
  provider: string;
  kind: string;
  payload: unknown;
  signatureValid: boolean;
  createdAt: string;
}

export interface AdminRefundItem {
  id: string;
  paymentId: string;
  amount: number;
  reason: string;
  status: string;
  actorId: string | null;
  disputeId: string | null;
  recoverTechnician: boolean;
  voucherCode: string | null;
  providerRefundRef: string | null;
  succeededAt: string | null;
  createdAt: string;
}

export interface AdminLedgerItem {
  id: string;
  technicianId: string;
  technicianName: string | null;
  technicianCode: string | null;
  bookingId: string | null;
  paymentId: string | null;
  kind: string;
  amount: number;
  originalAmount: number | null;
  status: string;
  availableAt: string;
  releasedAt: string | null;
  sourceKey: string;
  createdAt: string;
}

export interface AdminWeeklyPayouts {
  weekStart: string;
  eligible: Array<{
    technicianId: string;
    amount: number;
    balanceRevision: string;
    technicianName: string | null;
    technicianCode: string | null;
  }>;
  transferred: Array<{
    entryId: string;
    technicianId: string;
    weekStart: string;
    amount: number;
    transferredAt: string;
    technicianName: string | null;
    technicianCode: string | null;
  }>;
}
