import { createPaymentSchema, type BookingDetail, type BookingPayment } from '@homecare/shared';

export function shouldDiscardPaymentKey(status: number, code: string): boolean {
  return status >= 400 && status < 500 && code !== 'IDEMPOTENCY_IN_PROGRESS';
}

export const isBookingId = (value: unknown): value is string =>
  createPaymentSchema.safeParse({ bookingId: value }).success;

export function paymentState(
  booking: Pick<BookingDetail, 'id' | 'status' | 'paymentStatus'>,
  latest: BookingPayment | null,
  now = Date.now(),
) {
  const payment = latest?.bookingId === booking.id ? latest : null;

  if (payment?.status === 'REFUNDED') return 'refunded';
  if (booking.paymentStatus === 'PAID' || payment?.status === 'SUCCEEDED') return 'paid';
  if (booking.status !== 'WORK_DONE') return 'unavailable';
  if (payment?.status === 'PENDING') {
    if (payment.method === 'CASH') return 'cash-pending';
    return Date.parse(payment.expiresAt) > now ? 'gateway-pending' : 'gateway-expired';
  }
  if (payment?.status === 'FAILED')
    return payment.method === 'CASH' ? 'cash-disputed' : 'gateway-failed';
  if (payment?.status === 'CANCELLED') return 'gateway-cancelled';
  if (payment?.status === 'EXPIRED') return 'gateway-expired';
  return 'ready';
}

export const currency = new Intl.NumberFormat('vi-VN', {
  style: 'currency',
  currency: 'VND',
  maximumFractionDigits: 0,
});

export function formatPaymentTime(iso: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(new Date(iso));
}
