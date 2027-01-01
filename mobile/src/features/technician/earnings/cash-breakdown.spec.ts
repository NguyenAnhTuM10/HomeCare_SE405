import { cashBreakdown } from './cash-breakdown';

const job = {
  id: 'j',
  code: 'HC-1',
  createdAt: '2026-12-27T09:15:00.000Z',
  periods: ['day' as const],
};

// Đơn thật trên điện thoại ngày 27/12: thợ cộng tay 29.000 không ra 44.000 vì thiếu phí dịch vụ.
it('explains a cash job down to the last dong', () => {
  const parts = cashBreakdown({
    ...job,
    price: 145_000,
    commission: 29_000,
    net: 116_000,
    collected: 160_000,
    cashDebt: 44_000,
  })!;
  expect(parts).toEqual({ collected: 160_000, payBack: 44_000, feeAfterVoucher: 15_000 });
  expect(29_000 + parts.feeAfterVoucher).toBe(parts.payBack);
});

it('shows HomeCare paying the technician back when the voucher is larger', () => {
  const base = { ...job, price: 200_000, commission: 40_000, net: 160_000, cashDebt: 0 };
  expect(cashBreakdown({ ...base, collected: 115_000 })).toEqual({
    collected: 115_000,
    payBack: -45_000,
    feeAfterVoucher: -85_000,
  });
});

it('has nothing to break down when the customer paid in the app', () => {
  const base = { ...job, price: 200_000, commission: 40_000, net: 160_000 };
  expect(cashBreakdown({ ...base, collected: null, cashDebt: null })).toBeNull();
});
