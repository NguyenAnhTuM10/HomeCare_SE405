// Unit HC-105: kiểm tra các trạng thái thu tiền, thứ tự ưu tiên và mốc hết hạn.
import type { TechnicianCollection } from '@homecare/shared';
import { resolveTechnicianCollection } from './technician-collection';

const now = new Date('2026-12-20T08:00:00.000Z');
const future = new Date('2026-12-20T08:15:00.000Z');
const past = new Date('2026-12-20T07:59:59.999Z');
const booking = { status: 'WORK_DONE', paymentStatus: 'UNPAID', total: 217_000 } as const;
const snapshot = { bookingId: '00000000-0000-7000-8000-000000000001', booking };
const base = {
  bookingId: snapshot.bookingId,
  total: booking.total,
  method: null,
  expiresAt: null,
  paidAt: null,
};
const gateway = { expiresAt: future };
const cash = { status: 'PENDING', expiresAt: past, cashDecision: null };
const disputed = { ...cash, status: 'FAILED' };
const unpaid = { ...disputed, cashDecision: 'UNPAID' } as const;
type TestCase = [
  string,
  Parameters<typeof resolveTechnicianCollection>[0],
  Partial<TechnicianCollection>,
];

describe('resolveTechnicianCollection', () => {
  // PAY-3/PAY-6: giữ đúng thứ tự khi nhiều điều kiện cùng đúng.
  const cases: TestCase[] = [
    [
      'PAID trước mọi lượt thu',
      {
        ...snapshot,
        booking: { ...booking, status: 'COMPLETED', paymentStatus: 'PAID' },
        hasServiceDebt: true,
        cash,
        gateway,
        settled: { method: 'CASH', paidAt: past },
      },
      { state: 'PAID', method: 'CASH', paidAt: past.toISOString() },
    ],
    [
      'PAID khi lịch cũ thiếu giao dịch',
      { ...snapshot, booking: { ...booking, paymentStatus: 'PAID' } },
      { state: 'PAID' },
    ],
    [
      'chưa xong',
      { ...snapshot, booking: { ...booking, status: 'IN_PROGRESS' }, cash },
      { state: 'NOT_READY' },
    ],
    [
      'đã hủy',
      { ...snapshot, booking: { ...booking, status: 'CANCELLED' } },
      { state: 'NOT_READY' },
    ],
    ['có nợ', { ...snapshot, hasServiceDebt: true, cash, gateway }, { state: 'DEBT_REPORTED' }],
    [
      'tiền mặt chờ dù đã qua hạn tự xác nhận',
      { ...snapshot, cash, gateway },
      { state: 'CASH_PENDING', method: 'CASH', expiresAt: past.toISOString() },
    ],
    [
      'cổng còn hạn trước khoản tiền mặt bị phủ nhận',
      { ...snapshot, cash: disputed, gateway },
      { state: 'GATEWAY_PENDING', method: 'GATEWAY', expiresAt: future.toISOString() },
    ],
    [
      'khách phủ nhận sau khi cổng hết hạn',
      { ...snapshot, cash: disputed, gateway: { expiresAt: past } },
      { state: 'CASH_DISPUTED', method: 'CASH' },
    ],
    [
      'admin kết luận chưa trả',
      { ...snapshot, cash: unpaid },
      { state: 'CASH_UNPAID', method: 'CASH' },
    ],
    [
      'cổng còn hạn sau khi admin kết luận chưa trả',
      { ...snapshot, cash: unpaid, gateway },
      { state: 'GATEWAY_PENDING', method: 'GATEWAY', expiresAt: future.toISOString() },
    ],
    ['đúng mốc hết hạn của cổng', { ...snapshot, gateway: { expiresAt: now } }, { state: 'READY' }],
    ['chưa có khoản thu', snapshot, { state: 'READY' }],
  ];

  it.each(cases)('%s', (_title, input, expected) => {
    expect(resolveTechnicianCollection(input, now)).toEqual({ ...base, ...expected });
  });
});
