/**
 * Hợp đồng HC-57 cho màn thu nhập, API xác nhận của khách và sự kiện giải ngân.
 * Payments dùng chung schema strict giữa DTO và Outbox; số tiền tính theo VND nguyên.
 */
import { z } from 'zod';

// PAY-2 và CLAUDE.md quy tắc 2: khách chỉ gửi mã booking, server quyết định số tiền và trạng thái.
export const confirmSatisfactionSchema = z.object({ bookingId: z.uuid() }).strict();

export type EarningStatus = 'PENDING' | 'AVAILABLE' | 'HELD';

export interface EarningEntry {
  id: string;
  bookingId: string | null;
  paymentId: string | null;
  kind:
    'EARNING' | 'REFUND_RECOVERY' | 'CASH_SETTLEMENT' | 'CANCELLATION_FEE' | 'PAYOUT' | 'TOP_UP';
  amount: number;
  status: EarningStatus;
  availableAt: string;
  releasedAt: string | null;
  createdAt: string;
}

export const incomeReportSchema = z
  .object({
    totals: z.object({ day: z.int(), week: z.int(), month: z.int() }).strict(),
    jobs: z.array(
      z
        .object({
          id: z.uuid(),
          code: z.string(),
          createdAt: z.iso.datetime(),
          price: z.int(),
          commission: z.int(),
          net: z.int(),
          /** Tiền mặt thợ đã cầm của khách (giá dịch vụ + phí dịch vụ − mã giảm giá); null khi khách trả qua app. */
          collected: z.int().nonnegative().nullable(),
          /** Phần của đơn tiền mặt này thợ còn phải nộp lại HomeCare; null khi khách trả qua app. */
          cashDebt: z.int().nonnegative().nullable(),
          periods: z.array(z.enum(['day', 'week', 'month'])),
        })
        .strict(),
    ),
  })
  .strict();

export interface MyEarnings {
  income: z.infer<typeof incomeReportSchema>;
  totals: { pending: number; available: number; held: number };
  dispatchSuspended: boolean;
  debtLimit: number;
  entries: EarningEntry[];
}

// Mỗi bút toán phát đúng một lần chuyển sang khả dụng; định danh dòng dùng để khử trùng ở bên nhận.
export const earningReleasedSchema = z
  .object({
    entryId: z.uuid(),
    bookingId: z.uuid(),
    technicianId: z.uuid(),
    paymentId: z.uuid().nullable(),
    amount: z.number().int().nonnegative(),
    releasedAt: z.iso.datetime(),
  })
  .strict();
