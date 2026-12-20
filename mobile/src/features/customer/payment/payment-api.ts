import type {
  BookingDetail,
  BookingListResponse,
  BookingPaymentResponse,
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
  // Đọc giao dịch sau lịch để một lượt thu vừa commit không hiện Đã thanh toán mà thiếu phương thức.
  const booking = await api<BookingDetail>(`/bookings/${bookingId}`);
  const { payment } = await api<BookingPaymentResponse>(`/payments/booking/${bookingId}`);
  return { booking, payment };
}

export function startCheckout(bookingId: string, idempotencyKey: string) {
  return api<CreatePaymentResponse>('/payments', {
    method: 'POST',
    body: { bookingId, returnTo: 'MOBILE' },
    idempotencyKey,
  });
}
