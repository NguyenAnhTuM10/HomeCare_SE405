import {
  createPaymentSchema,
  type BookingDetail,
  type BookingPayment,
  type Dispute,
} from '@homecare/shared';

export function shouldDiscardPaymentKey(status: number, code: string): boolean {
  return status >= 400 && status < 500 && code !== 'IDEMPOTENCY_IN_PROGRESS';
}

export const isBookingId = (value: unknown): value is string =>
  createPaymentSchema.safeParse({ bookingId: value }).success;

/**
 * HC-105/HC-63: khoản tiền mặt bị phủ nhận giữ trạng thái FAILED mãi, nên phải xét khiếu nại để biết
 * còn đang xử lý hay không. Chưa thấy khiếu nại nào nghĩa là worker chưa kịp mở: coi như đang xử lý.
 */
export function cashDisputeOpen(
  disputes: Array<Pick<Dispute, 'bookingId' | 'status'>>,
  bookingId: string,
): boolean {
  const mine = disputes.filter((dispute) => dispute.bookingId === bookingId);
  return !mine.length || mine.some(({ status }) => status === 'OPEN' || status === 'REVIEWING');
}

export function paymentState(
  booking: Pick<BookingDetail, 'id' | 'status' | 'paymentStatus'>,
  latest: BookingPayment | null,
  now = Date.now(),
  disputeOpen = true,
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
    return payment.method !== 'CASH'
      ? 'gateway-failed'
      : disputeOpen
        ? 'cash-disputed'
        : 'cash-dispute-closed';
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
  if (cashOnly) return 'CASH';
  // Server không nhận báo thu tiền mặt lần hai cho lịch đã bị phủ nhận, nên chỉ còn lối trả qua cổng.
  return state === 'gateway-pending' || state === 'cash-dispute-closed' ? 'GATEWAY' : selected;
}

/**
 * HC-105 (AC6): khi khách đã báo chưa trả tiền mặt, không còn lối trả qua cổng trong lúc HomeCare
 * xử lý khiếu nại, tránh khách trả hai lần. Khiếu nại đóng thì mở lại để lịch không kẹt ở chờ trả tiền. Chỉ các trạng thái này mới hiện danh sách phương thức.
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
