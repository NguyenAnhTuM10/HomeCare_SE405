import type { BookingDetail, BookingPayment } from '@homecare/shared';
import { isBookingId, paymentState, shouldDiscardPaymentKey } from './payment-state';

const booking: Pick<BookingDetail, 'id' | 'status' | 'paymentStatus'> = {
  id: '019a6123-4567-7abc-8def-0123456789ab',
  status: 'WORK_DONE',
  paymentStatus: 'UNPAID',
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
  expect(paymentState(booking, { ...cash, status: 'SUCCEEDED' }, now)).toBe('paid');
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
