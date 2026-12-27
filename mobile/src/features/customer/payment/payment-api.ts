import type {
  BookingDetail,
  BookingListResponse,
  BookingPaymentResponse,
  CreatePaymentResponse,
  CustomerDebtListResponse,
} from '@homecare/shared';
import { api } from '@/lib/api-client';
import { canPay } from './payment-state';

/** Các lịch thợ đã báo chưa thu được: chỉ trả qua mục "Khoản cần thanh toán". */
async function serviceDebtBookings() {
  const { debts } = await api<CustomerDebtListResponse>('/payments/debts/me');
  return new Set(
    debts
      .filter((debt) => debt.kind === 'UNPAID_SERVICE' && debt.status === 'OPEN')
      .map((debt) => debt.bookingId),
  );
}

export async function listPayableBookings(cursor?: string) {
  const query = new URLSearchParams({ tab: 'active' });
  if (cursor) query.set('cursor', cursor);
  const [result, indebted] = await Promise.all([
    api<BookingListResponse>(`/bookings?${query.toString()}`),
    serviceDebtBookings(),
  ]);
  return {
    ...result,
    // Lịch đã thành nợ hiện ở mục nợ phía trên; để cả hai nơi khách sẽ tưởng phải trả hai lần.
    items: result.items.filter(
      (booking) =>
        booking.total > 0 &&
        canPay(booking) &&
        booking.paymentStatus === 'UNPAID' &&
        !indebted.has(booking.id),
    ),
  };
}

export async function getPayment(bookingId: string) {
  // Đọc giao dịch sau lịch để một lượt thu vừa commit không hiện Đã thanh toán mà thiếu phương thức.
  const booking = await api<BookingDetail>(`/bookings/${bookingId}`);
  const { payment } = await api<BookingPaymentResponse>(`/payments/booking/${bookingId}`);
  const serviceDebt =
    booking.status === 'WORK_DONE' &&
    booking.paymentStatus === 'UNPAID' &&
    (await serviceDebtBookings()).has(bookingId);
  return { booking: { ...booking, serviceDebt }, payment };
}

export function startCheckout(bookingId: string, idempotencyKey: string) {
  return api<CreatePaymentResponse>('/payments', {
    method: 'POST',
    body: { bookingId, returnTo: 'MOBILE' },
    idempotencyKey,
  });
}
