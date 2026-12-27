import type { BookingDetail, BookingPayment } from '@homecare/shared';
import {
  canChoosePaymentMethod,
  effectivePaymentMethod,
  isBookingId,
  paymentState,
  shouldDiscardPaymentKey,
  shouldPollPayment,
  type PaymentViewState,
} from './payment-state';

const booking: Pick<BookingDetail, 'id' | 'status' | 'paymentStatus' | 'total'> & {
  service: Pick<BookingDetail['service'], 'domain'>;
} = {
  id: '019a6123-4567-7abc-8def-0123456789ab',
  status: 'WORK_DONE',
  paymentStatus: 'UNPAID',
  total: 215_000,
  service: { domain: 'REPAIR' },
};

const pending: BookingPayment = {
  paymentId: '019a6123-4567-7abc-8def-0123456789ac',
  bookingId: booking.id,
  method: 'GATEWAY',
  status: 'PENDING',
  amount: 215_000,
  paidAt: null,
  expiresAt: '2026-12-12T02:15:00.000Z',
};
const now = Date.parse('2026-12-12T02:00:00.000Z');

it('uses only an individual UUID from the callback to look up a booking', () => {
  expect(isBookingId(booking.id)).toBe(true);
  for (const input of [undefined, [booking.id], '00', '../other', 'booking/paid']) {
    expect(isBookingId(input)).toBe(false);
  }
});

it('cho trả từ lúc đặt tới lúc thợ làm xong, trừ lịch kiểm định và lịch đã đóng', () => {
  for (const status of ['PENDING_DISPATCH', 'ASSIGNED', 'IN_PROGRESS'] as const) {
    expect(paymentState({ ...booking, status }, null)).toBe('ready');
    // Kiểm định còn cộng tiền sửa trong lúc làm nên đợi xong mới biết đủ số tiền.
    expect(paymentState({ ...booking, status, service: { domain: 'INSPECTION' } }, null)).toBe(
      'unavailable',
    );
    // Ca làm lại bảo hành 0 đồng: không có gì để trả trước.
    expect(paymentState({ ...booking, status, total: 0 }, null)).toBe('unavailable');
  }
  for (const status of ['CANCELLED', 'COMPLETED'] as const)
    expect(paymentState({ ...booking, status }, null)).toBe('unavailable');
  // Lịch đã ghi nợ: không mở lại lựa chọn phương thức, nhưng trả xong thì vẫn báo đã thanh toán.
  expect(paymentState({ ...booking, serviceDebt: true }, null)).toBe('debt');
  expect(paymentState({ ...booking, serviceDebt: true, paymentStatus: 'PAID' }, null)).toBe('paid');
  expect(paymentState(booking, null)).toBe('ready');
  expect(paymentState({ ...booking, status: 'COMPLETED', paymentStatus: 'PAID' }, null)).toBe(
    'paid',
  );
});

it('waits for a matching payment status from the API', () => {
  expect(paymentState(booking, pending, now)).toBe('gateway-pending');
  expect(paymentState(booking, { ...pending, status: 'SUCCEEDED' }, now)).toBe('paid');
  expect(paymentState(booking, { ...pending, status: 'SUCCEEDED', bookingId: 'other' }, now)).toBe(
    'ready',
  );
  expect(paymentState(booking, { ...pending, status: 'CANCELLED' }, now)).toBe('gateway-cancelled');
  expect(paymentState(booking, { ...pending, status: 'FAILED' }, now)).toBe('gateway-failed');
  expect(paymentState(booking, pending, Date.parse(pending.expiresAt))).toBe('gateway-expired');
});

// PAY-6: màn đang mở thấy khoản COD đã chốt ngay lần tải lại kế tiếp.
it('polls an unpaid bill until the server returns a successful cash collection', () => {
  const cash = { ...pending, method: 'CASH', status: 'SUCCEEDED' } as const;
  expect(shouldPollPayment(paymentState(booking, null, now))).toBe(true);
  const next = paymentState(booking, cash, now);
  expect(next).toBe('paid');
  expect(shouldPollPayment(next)).toBe(false);
});

it.each(['PENDING', 'FAILED', 'CANCELLED'] as const)(
  'allows payment after legacy CASH %s',
  (status) => {
    const state = paymentState(booking, { ...pending, method: 'CASH', status }, now);
    expect(state).toBe('ready');
    expect(canChoosePaymentMethod(state)).toBe(true);
  },
);

describe('payment retry keys', () => {
  it.each([
    [409, 'IDEMPOTENCY_IN_PROGRESS', false],
    [409, 'IDEMPOTENCY_KEY_REUSED', true],
    [400, 'VALIDATION_FAILED', true],
    [503, 'DEPENDENCY_UNAVAILABLE', false],
    [0, 'INTERNAL', false],
  ] as const)('discards the key for %s %s: %s', (status, code, discard) => {
    expect(shouldDiscardPaymentKey(status, code)).toBe(discard);
  });
});

// HC-105 AC5: màn đang mở tự tải lại cho đến khi trạng thái kết thúc.
describe('auto refresh', () => {
  it.each([
    ['ready', true],
    ['gateway-pending', true],
    ['gateway-expired', true],
    ['gateway-failed', true],
    ['gateway-cancelled', true],
    ['paid', false],
    ['refunded', false],
    ['unavailable', false],
    ['debt', true],
  ] as const)('polls %s: %s', (state, poll) => {
    expect(shouldPollPayment(state)).toBe(poll);
  });
});

describe('method choice', () => {
  it('offers payment methods only for bills the customer can still pay', () => {
    expect(canChoosePaymentMethod('paid')).toBe(false);
    expect(canChoosePaymentMethod('refunded')).toBe(false);
    expect(canChoosePaymentMethod('unavailable')).toBe(false);
    expect(canChoosePaymentMethod('debt')).toBe(false);
    expect(canChoosePaymentMethod('ready')).toBe(true);
    expect(canChoosePaymentMethod('gateway-failed')).toBe(true);
  });

  it('keeps the customer choice across refreshes, forcing only gateway-pending and zero totals', () => {
    const states: PaymentViewState[] = ['ready', 'gateway-expired', 'gateway-failed'];
    for (const state of states) expect(effectivePaymentMethod(state, false, 'CASH')).toBe('CASH');
    expect(effectivePaymentMethod('gateway-pending', false, 'CASH')).toBe('GATEWAY');
    expect(effectivePaymentMethod('ready', true, 'GATEWAY')).toBe('CASH');
  });
});
