import {
  type BookingDetail,
  type BookingListResponse,
  type BookingPayment,
  type ListBookingsQuery,
} from '@homecare/shared';
import { canPay } from '../payment/payment-state';

export type ScheduleTab = ListBookingsQuery['tab'];

// HC-99: ẩn nút khi đã hết cả hạn thường và hạn bảo hành. BookingDetail hiện chưa
// có completedAt, nên không suy đoán từ giờ hẹn mà để POST /disputes kiểm tra.
export function disputeWindow(
  booking: Pick<BookingDetail, 'status'> & {
    service: Pick<BookingDetail['service'], 'domain'>;
    completedAt?: string | null;
  },
  now = Date.now(),
) {
  if (booking.status !== 'COMPLETED') return null;
  const elapsed = now - Date.parse(booking.completedAt ?? '');
  const day = 24 * 60 * 60 * 1000;
  if (!Number.isFinite(elapsed) || elapsed <= day) return 'standard';
  return booking.service.domain === 'REPAIR' && elapsed <= 7 * day ? 'warranty' : null;
}

export const scheduleTabs: { id: ScheduleTab; label: string }[] = [
  { id: 'upcoming', label: 'Sắp tới' },
  { id: 'active', label: 'Đang làm' },
  { id: 'done', label: 'Đã xong' },
  { id: 'cancelled', label: 'Đã hủy' },
];

// Chỉ đổi tab khi chọn tab KHÁC: màn hình xóa danh sách khi đổi tab và chỉ tải lại khi `tab` đổi,
// nên bấm lại tab đang chọn sẽ để lại danh sách trống.
export function shouldSwitchTab(current: ScheduleTab, selected: ScheduleTab) {
  return current !== selected;
}

// Quyết định nút nào được hiện ở màn chi tiết. Đây chỉ là lọc giao diện, máy chủ vẫn kiểm lại mọi
// điều kiện. `paymentMethod` là bắt buộc để nơi gọi không quên; chưa tải được thì truyền undefined.
export function allowedActions(
  booking: Pick<BookingDetail, 'status' | 'paymentStatus' | 'scheduledStart' | 'total'> & {
    service: Pick<BookingDetail['service'], 'domain'>;
  },
  paymentMethod: BookingPayment['method'] | undefined,
  now = Date.now(),
) {
  // Đổi lịch chỉ được khi KTV chưa xuất phát.
  const canChange = booking.status === 'PENDING_DISPATCH' || booking.status === 'ASSIGNED';
  return {
    // Hủy được đến khi KTV bắt đầu làm; phí hủy (nếu có) do máy chủ tính.
    cancel: canChange || booking.status === 'EN_ROUTE' || booking.status === 'ARRIVED',
    // Đổi lịch phải cách giờ hẹn cũ ít nhất 2 giờ (luật hủy/đổi lịch).
    reschedule: canChange && Date.parse(booking.scheduledStart) - now >= 2 * 60 * 60 * 1000,
    // Chỉ theo dõi vị trí khi KTV đang trên đường.
    tracking: booking.status === 'EN_ROUTE',
    // Chưa trả thì trả được từ lúc đặt tới lúc thợ làm xong.
    payment: canPay(booking) && booking.paymentStatus === 'UNPAID',
    // "Xác nhận hài lòng" giải ngân sớm khoản thu nhập đang giữ (EARNING). Đơn tiền mặt không có
    // khoản này (KTV đã cầm tiền) nên máy chủ luôn trả EARNING_NOT_READY; chỉ đơn qua cổng mới hiện.
    satisfaction:
      booking.status === 'COMPLETED' &&
      booking.paymentStatus === 'PAID' &&
      paymentMethod === 'GATEWAY',
  };
}

// HC-105: nút thanh toán ở chi tiết lịch WORK_DONE theo khoản gần nhất. Tiền mặt đang chờ khách
// xác nhận thì ghi rõ việc cần làm; đã báo chưa trả (khoản CASH FAILED) thì chỉ dẫn tới màn trạng thái,
// màn đó mới biết khiếu nại còn đang xử lý hay đã đóng. Chưa tải được khoản thì giữ nhãn mặc định.
export function paymentButton(
  payment: Pick<BookingPayment, 'method' | 'status'> | null,
  status: BookingDetail['status'] = 'WORK_DONE',
): {
  label: string;
} {
  if (payment?.method === 'CASH' && payment.status === 'FAILED')
    return { label: 'Xem trạng thái thanh toán' };
  if (payment?.method === 'CASH' && payment.status === 'PENDING')
    return { label: 'Xác nhận đã trả tiền mặt' };
  return { label: status === 'WORK_DONE' ? 'Thanh toán' : 'Trả trước qua app' };
}

export function mergeBookingPage(
  previous: BookingListResponse,
  next: BookingListResponse,
): BookingListResponse {
  const seen = new Set(previous.items.map(({ id }) => id));
  return {
    items: [...previous.items, ...next.items.filter(({ id }) => !seen.has(id))],
    nextCursor: next.nextCursor,
  };
}

export interface ScheduleAttempt {
  bookingId: string;
  action: 'cancel' | 'reschedule' | 'satisfaction' | 'inspection';
  body: string;
  key: string;
}

// Sinh/giữ Idempotency-Key cho hủy, đổi lịch và xác nhận hài lòng: gửi lại đúng yêu cầu cũ (cùng
// lịch, cùng hành động, cùng nội dung) thì dùng lại key để máy chủ không thực hiện hai lần khi mạng
// lỗi; đổi bất kỳ phần nào là yêu cầu mới nên cần key mới.
export function nextScheduleAttempt(
  prior: ScheduleAttempt | null,
  bookingId: string,
  action: ScheduleAttempt['action'],
  body: string,
  createKey: () => string,
): ScheduleAttempt {
  return prior?.bookingId === bookingId && prior.action === action && prior.body === body
    ? prior
    : { bookingId, action, body, key: createKey() };
}

// Spec đồ cũ mục 6.1: kiểm định phải qua hồ sơ máy và không chọn kỹ thuật viên quen.
export function canRebookTechnician(
  booking: Pick<BookingDetail, 'status' | 'technician'> & {
    service: Pick<BookingDetail['service'], 'domain'>;
  },
) {
  return (
    booking.service.domain !== 'INSPECTION' &&
    booking.status === 'COMPLETED' &&
    !!booking.technician
  );
}

export function bookingDetailDisplay(
  booking: Pick<BookingDetail, 'status' | 'paymentStatus' | 'warrantyRedo' | 'technician'>,
) {
  const paid = booking.paymentStatus === 'PAID';
  const { warrantyRedo, technician } = booking;
  return {
    paymentLabel: warrantyRedo
      ? 'Miễn phí (bảo hành)'
      : !paid
        ? 'Chưa thanh toán'
        : // Đã trả trước rồi hủy: máy chủ chuyển tiền về Ví ngay lúc hủy.
          booking.status === 'CANCELLED'
          ? 'Đã hoàn vào Ví, trừ phí hủy nếu có'
          : 'Đã thanh toán',
    reviewTechnician: booking.status === 'COMPLETED' && (paid || warrantyRedo) ? technician : null,
  };
}

// Trước khi thợ làm xong, khách trả ngay hay để sau đều được nên nói rõ hai cách thay vì "Chưa chọn phương thức".
// Lịch hủy và bảo hành miễn phí không hiện câu này.
export function paymentLine(
  booking: Pick<
    BookingDetail,
    'status' | 'paymentStatus' | 'warrantyRedo' | 'technician' | 'total'
  > & { service: Pick<BookingDetail['service'], 'domain'> },
  method: BookingPayment['method'] | undefined,
) {
  const { paymentLabel } = bookingDetailDisplay(booking);
  if (booking.warrantyRedo) return paymentLabel;
  const notDue = !['WORK_DONE', 'COMPLETED', 'CANCELLED'].includes(booking.status);
  if (notDue && booking.paymentStatus === 'UNPAID')
    return canPay(booking)
      ? 'Trả ngay qua app, hoặc trả khi thợ làm xong'
      : 'Thanh toán sau khi thợ làm xong, qua app hoặc tiền mặt';
  if (booking.status === 'CANCELLED') return paymentLabel;
  const methodLabel =
    method === 'CASH'
      ? 'Tiền mặt'
      : method === 'GATEWAY'
        ? 'Qua ứng dụng'
        : 'Chưa chọn phương thức';
  return `${paymentLabel} · ${methodLabel}`;
}

export const statusLabels: Record<BookingDetail['status'], string> = {
  PENDING_DISPATCH: 'Đang điều phối',
  ASSIGNED: 'Đã có kỹ thuật viên',
  EN_ROUTE: 'Kỹ thuật viên đang di chuyển',
  ARRIVED: 'Kỹ thuật viên đã đến',
  IN_PROGRESS: 'Đang thực hiện',
  WORK_DONE: 'Chờ thanh toán',
  COMPLETED: 'Hoàn tất',
  CANCELLED: 'Đã hủy',
};
