import {
  TAB_STATUSES,
  type BookingDetail,
  type BookingListResponse,
  type ListBookingsQuery,
} from '@homecare/shared';

export type ScheduleTab = ListBookingsQuery['tab'];

export const scheduleTabs: { id: ScheduleTab; label: string }[] = [
  { id: 'upcoming', label: 'Sắp tới' },
  { id: 'active', label: 'Đang làm' },
  { id: 'done', label: 'Đã xong' },
  { id: 'cancelled', label: 'Đã hủy' },
];

export function tabForStatus(status: BookingDetail['status']): ScheduleTab {
  return scheduleTabs.find(({ id }) => (TAB_STATUSES[id] as readonly string[]).includes(status))!
    .id;
}

export function allowedActions(
  booking: Pick<BookingDetail, 'status' | 'paymentStatus' | 'scheduledStart'>,
  now = Date.now(),
) {
  const canChange = booking.status === 'PENDING_DISPATCH' || booking.status === 'ASSIGNED';
  return {
    cancel: canChange || booking.status === 'EN_ROUTE' || booking.status === 'ARRIVED',
    reschedule: canChange && Date.parse(booking.scheduledStart) - now >= 2 * 60 * 60 * 1000,
    tracking: booking.status === 'EN_ROUTE',
    payment: booking.status === 'WORK_DONE' && booking.paymentStatus === 'UNPAID',
    satisfaction: booking.status === 'COMPLETED' && booking.paymentStatus === 'PAID',
  };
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
  action: 'cancel' | 'reschedule' | 'satisfaction';
  body: string;
  key: string;
}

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
