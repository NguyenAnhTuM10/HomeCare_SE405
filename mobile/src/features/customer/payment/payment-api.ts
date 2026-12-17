import type {
  BookingDetail,
  BookingListResponse,
  BookingPaymentResponse,
  CashPaymentResponse,
  CreatePaymentResponse,
} from '@homecare/shared';
import { api } from '@/lib/api-client';

export async function listPayableBookings(cursor?: string) {
  const query = new URLSearchParams({ tab: 'active' });
  if (cursor) query.set('cursor', cursor);
  const result = await api<BookingListResponse>(`/bookings?${query.toString()}`);
  return {
    ...result,
    items: result.items.filter(
      (booking) => booking.status === 'WORK_DONE' && booking.paymentStatus === 'UNPAID',
    ),
  };
}

export async function getPayment(bookingId: string) {
  const [booking, { payment }] = await Promise.all([
    api<BookingDetail>(`/bookings/${bookingId}`),
    api<BookingPaymentResponse>(`/payments/booking/${bookingId}`),
  ]);
  return { booking, payment };
}

export function startCheckout(bookingId: string, idempotencyKey: string) {
  return api<CreatePaymentResponse>('/payments', {
    method: 'POST',
    body: { bookingId, returnTo: 'MOBILE' },
    idempotencyKey,
  });
}

export function confirmCashPayment(bookingId: string, paid: boolean, idempotencyKey: string) {
  return api<CashPaymentResponse>('/payments/cash/confirm', {
    method: 'POST',
    body: { bookingId, paid },
    idempotencyKey,
  });
}
