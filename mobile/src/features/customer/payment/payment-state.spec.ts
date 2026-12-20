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

const booking: Pick<BookingDetail, 'id' | 'status' | 'paymentStatus'> = {
  id: '019a6123-4567-7abc-8def-0123456789ab',
  status: 'WORK_DONE',
  paymentStatus: 'UNPAID',
};

const pending: BookingPayment = {
  paymentId: '019a6123-4567-7abc-8def-0123456789ac',
  bookingId: booking.id,
  method: 'GATEWAY',
  cashDecision: null,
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

it('offers payment only for completed work with unpaid bills', () => {
  expect(paymentState({ ...booking, status: 'IN_PROGRESS' }, null)).toBe('unavailable');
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

it('leaves cash pending through the auto-confirm deadline until the API decides', () => {
  const cash = { ...pending, method: 'CASH' } as const;
  expect(paymentState(booking, cash, Date.parse(cash.expiresAt))).toBe('cash-pending');
  expect(paymentState(booking, { ...cash, status: 'FAILED' }, now)).toBe('cash-disputed');
  expect(paymentState(booking, { ...cash, status: 'SUCCEEDED', cashDecision: 'PAID' }, now)).toBe(
    'paid',
  );
});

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
    ['cash-pending', true],
    ['gateway-pending', true],
    ['gateway-expired', true],
    ['gateway-failed', true],
    ['gateway-cancelled', true],
    ['cash-disputed', true],
    ['cash-dispute-closed', true],
    ['paid', false],
    ['refunded', false],
    ['unavailable', false],
  ] as const)('polls %s: %s', (state, poll) => {
    expect(shouldPollPayment(state)).toBe(poll);
  });
});

// HC-105 AC6: đã phủ nhận thì không còn phương thức thanh toán nào để chọn.
describe('method choice', () => {
  it('offers no method while a cash dispute is open', () => {
    expect(canChoosePaymentMethod('cash-disputed')).toBe(false);
    expect(canChoosePaymentMethod('cash-pending')).toBe(false);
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

// PAY-6: chỉ kết luận UNPAID mở lại cổng, kể cả khi khiếu nại gộp còn mở.
it('mở lại lựa chọn trả qua cổng sau kết luận khách chưa trả', () => {
  const closed = paymentState(booking, {
    ...pending,
    status: 'FAILED',
    method: 'CASH',
    cashDecision: 'UNPAID',
  });
  expect(closed).toBe('cash-dispute-closed');
  expect(canChoosePaymentMethod(closed)).toBe(true);
  expect(effectivePaymentMethod(closed, false, 'CASH')).toBe('GATEWAY');
  expect(effectivePaymentMethod(closed, true, 'CASH')).toBe('GATEWAY');
});
