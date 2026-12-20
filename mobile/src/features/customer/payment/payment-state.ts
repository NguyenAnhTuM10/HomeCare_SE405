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
  if (payment?.status === 'FAILED') {
    if (payment.method !== 'CASH') return 'gateway-failed';
    // PAY-6: kết luận đi cùng khoản tiền nên app vẫn khóa cổng khi worker chưa tạo khiếu nại.
    return payment.cashDecision === 'UNPAID' ? 'cash-dispute-closed' : 'cash-disputed';
  }
  if (payment?.status === 'CANCELLED') return 'gateway-cancelled';
  if (payment?.status === 'EXPIRED') return 'gateway-expired';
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
  // Server không nhận báo thu tiền mặt lần hai cho lịch đã bị phủ nhận, nên chỉ còn lối trả qua cổng.
  if (state === 'gateway-pending' || state === 'cash-dispute-closed') return 'GATEWAY';
  return cashOnly ? 'CASH' : selected;
}

/**
 * HC-105 (AC6): khi khách đã báo chưa trả tiền mặt, không còn lối trả qua cổng trong lúc HomeCare
 * xử lý, tránh khách trả hai lần. Chỉ mở lại lối trả sau khi admin kết luận khách chưa trả.
 */
export function canChoosePaymentMethod(state: PaymentViewState): boolean {
  return !['unavailable', 'paid', 'refunded', 'cash-pending', 'cash-disputed'].includes(state);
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
