import type { MyEarnings } from '@homecare/shared';
import type { TechnicianLedgerEntry } from '../../../generated/prisma/client';

const DAY = 86400000;
const OFFSET = 7 * 3600000;

export function incomePeriods(now: Date) {
  const local = new Date(now.getTime() + OFFSET);
  const month = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - OFFSET;
  const day = month + (local.getUTCDate() - 1) * DAY;
  return { day, week: day - ((local.getUTCDay() + 6) % 7) * DAY, month };
}

type Row = Pick<
  TechnicianLedgerEntry,
  'id' | 'bookingId' | 'createdAt' | 'kind' | 'amount' | 'originalAmount' | 'status'
>;

// Newest first. Credits settle older debits first, including refund recoveries.
export function buildIncome(
  rows: Row[],
  bookings: { id: string; code: string; subtotal: number }[],
  starts: ReturnType<typeof incomePeriods>,
  available: number,
) {
  const prices = new Map(bookings.map((b) => [b.id, b]));
  const income: MyEarnings['income'] = { totals: { day: 0, week: 0, month: 0 }, jobs: [] };
  let remaining = Math.max(0, -available);
  for (const row of rows) {
    const cash = row.kind === 'CASH_SETTLEMENT';
    const net = cash ? row.originalAmount : row.amount;
    if (net === null) continue;
    const periods = (['day', 'week', 'month'] as const).filter(
      (key) => row.createdAt.getTime() >= starts[key],
    );
    for (const key of periods) income.totals[key] += net;
    const outstanding =
      row.status === 'AVAILABLE' ? Math.min(remaining, Math.max(0, -row.amount)) : 0;
    remaining -= outstanding;
    const booking = row.bookingId && prices.get(row.bookingId);
    if (!booking || (!cash && row.kind !== 'EARNING')) continue;
    const commission = booking.subtotal - net;
    income.jobs.push({
      id: row.id,
      code: booking.code,
      createdAt: row.createdAt.toISOString(),
      price: booking.subtotal,
      commission,
      net,
      periods,
      // Bút toán tiền mặt là E − T nên T = E − bút toán. Nợ gồm cả hoa hồng lẫn phí dịch vụ khách đã đưa thợ:
      // chỉ hiện hoa hồng thì cộng các đơn lại không bằng số dư âm.
      collected: cash ? net - row.amount : null,
      cashDebt: cash ? outstanding : null,
    });
  }
  return income;
}
