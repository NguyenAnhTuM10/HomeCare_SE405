import { incomePeriods, buildIncome } from './income';
import { incomeReportSchema } from '@homecare/shared';
import { randomUUID } from 'node:crypto';

const createdAt = new Date('2026-02-28T17:00:00Z');
const starts = incomePeriods(createdAt);
const row = {
  id: randomUUID(),
  bookingId: 'b',
  kind: 'CASH_SETTLEMENT',
  createdAt,
  status: 'AVAILABLE',
  amount: -55,
  originalAmount: 160,
} as const;
const bookings = [{ id: 'b', code: 'HC1', subtotal: 200 }];

it('uses Vietnam midnight and Monday even across months', () => {
  const report = buildIncome(
    [row, { ...row, kind: 'REFUND_RECOVERY', amount: -20, createdAt: new Date(+createdAt - 1) }],
    bookings,
    starts,
    -30,
  );
  expect(incomeReportSchema.parse(report).totals).toEqual({ day: 160, week: 140, month: 160 });
  expect(report.jobs[0]).toMatchObject({
    commission: 40,
    net: 160,
    collected: 215,
    cashDebt: 30,
  });
});
it('owes commission plus the service fee, and clears paid debt', () => {
  for (const [balance, debt] of [
    [-55, 55],
    [0, 0],
    [30, 0],
  ] as const) {
    expect(buildIncome([row], bookings, starts, balance).jobs[0]?.cashDebt).toBe(debt);
  }
});
