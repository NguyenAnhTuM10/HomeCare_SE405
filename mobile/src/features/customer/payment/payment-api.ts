import type {
  BookingDetail,
  BookingListResponse,
  BookingPaymentResponse,
  CashPaymentResponse,
  CreatePaymentResponse,
  DisputeList,
} from '@homecare/shared';
import { api } from '@/lib/api-client';
import { cashDisputeOpen } from './payment-state';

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
  // Chỉ hỏi khiếu nại khi khoản tiền mặt đã bị phủ nhận. Không đọc được thì giữ như đang xử lý, vì mời
  // trả nhầm trong lúc tranh chấp nguy hiểm hơn là chờ lần tự tải sau.
  const denied = booking.paymentStatus === 'UNPAID' && payment?.status === 'FAILED';
  const disputeOpen =
    denied && payment.method === 'CASH'
      ? await api<DisputeList>('/disputes/me')
          .then(({ items }) => cashDisputeOpen(items, bookingId))
          .catch(() => true)
      : false;
  return { booking, payment, disputeOpen };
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
