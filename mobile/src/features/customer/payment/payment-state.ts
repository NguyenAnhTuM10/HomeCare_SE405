import { createPaymentSchema, type BookingDetail, type BookingPayment } from '@homecare/shared';

export function shouldDiscardPaymentKey(status: number, code: string): boolean {
  return status >= 400 && status < 500 && code !== 'IDEMPOTENCY_IN_PROGRESS';
}

export const isBookingId = (value: unknown): value is string =>
  createPaymentSchema.safeParse({ bookingId: value }).success;

type Payable = Pick<BookingDetail, 'status' | 'total'> & {
  service: Pick<BookingDetail['service'], 'domain'>;
};

/**
 * Giá đã chốt lúc đặt nên trả qua app lúc nào cũng được, từ khi đặt tới khi thợ làm xong. Lịch kiểm định đồ cũ còn cộng
 * tiền sửa nên đợi xong. Máy chủ kiểm lại cùng luật này (backend booking/domain/payable.policy.ts).
 */
export function canPay({ status, total, service }: Payable): boolean {
  if (status === 'WORK_DONE') return true;
  if (status === 'CANCELLED' || status === 'COMPLETED') return false;
  return total > 0 && service.domain !== 'INSPECTION';
}

export function paymentState(
  booking: Payable & Pick<BookingDetail, 'id' | 'paymentStatus'> & { serviceDebt?: boolean },
  latest: BookingPayment | null,
  now = Date.now(),
) {
  const payment = latest?.bookingId === booking.id ? latest : null;

  if (payment?.status === 'REFUNDED') return 'refunded';
  if (booking.paymentStatus === 'PAID' || payment?.status === 'SUCCEEDED') return 'paid';
  if (!canPay(booking)) return 'unavailable';
  // Thợ đã báo chưa thu được: không thu tiền mặt nữa, khách trả bằng nút Trả nợ.
  if (booking.serviceDebt) return 'debt';
  // PAY-6: lượt tiền mặt cũ không khóa lựa chọn thanh toán khi lịch còn chờ trả.
  if (payment?.method !== 'GATEWAY') return 'ready';
  if (payment.status === 'PENDING') {
    return Date.parse(payment.expiresAt) > now ? 'gateway-pending' : 'gateway-expired';
  }
  if (payment.status === 'FAILED') return 'gateway-failed';
  if (payment.status === 'CANCELLED') return 'gateway-cancelled';
  if (payment.status === 'EXPIRED') return 'gateway-expired';
  return 'ready';
}

export type PaymentViewState = ReturnType<typeof paymentState>;

/** Hóa đơn đã trả hoặc đã hoàn tiền: khách không còn việc gì để làm với lịch này ở tab Thanh toán. */
export function isSettledPayment(state: PaymentViewState): boolean {
  return state === 'paid' || state === 'refunded';
}

/**
 * HC-105: màn thanh toán tự tải lại 5 giây một lần khi lịch còn ở trạng thái chưa kết thúc, để
 * khách đang mở màn vẫn thấy lúc kỹ thuật viên bấm "Đã thu tiền mặt" (không cần kéo cập nhật).
 * Dừng khi đã trả/hoàn tiền hoặc lịch chưa tới bước thanh toán.
 */
export function shouldPollPayment(state: PaymentViewState): boolean {
  return !isSettledPayment(state) && state !== 'unavailable';
}

/**
 * HC-105: phương thức được chọn lúc hiển thị. Đang chờ cổng thì khóa ở cổng; lịch 0đ chỉ có tiền
 * mặt. Lựa chọn của khách (`selected`) được giữ nguyên qua các lần tải lại.
 */
export function effectivePaymentMethod(
  state: PaymentViewState,
  cashOnly: boolean,
  selected: 'GATEWAY' | 'CASH',
): 'GATEWAY' | 'CASH' {
  if (cashOnly) return 'CASH';
  return state === 'gateway-pending' ? 'GATEWAY' : selected;
}

export function canChoosePaymentMethod(state: PaymentViewState): boolean {
  return state !== 'unavailable' && state !== 'debt' && !isSettledPayment(state);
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
