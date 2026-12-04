import type {
  NotificationAudience,
  NotificationData,
  NotificationTemplate,
} from '@homecare/shared';

export interface NotificationContent {
  title: string;
  body: string;
}

/** Which booking statuses each side is told about, and with what words */
const BOOKING_STATUS_MESSAGES: Record<
  NotificationAudience,
  Record<string, (code: string) => NotificationContent>
> = {
  CUSTOMER: {
    ASSIGNED: (code) => ({
      title: 'Đã có kỹ thuật viên',
      body: `Đơn ${code} đã được gán kỹ thuật viên.`,
    }),
    EN_ROUTE: (code) => ({
      title: 'Kỹ thuật viên đang đến',
      body: `Kỹ thuật viên đang trên đường đến cho đơn ${code}.`,
    }),
    ARRIVED: (code) => ({
      title: 'Kỹ thuật viên đã đến',
      body: `Kỹ thuật viên đã đến nơi cho đơn ${code}.`,
    }),
    WORK_DONE: (code) => ({
      title: 'Công việc đã làm xong',
      body: `Kỹ thuật viên đã làm xong đơn ${code}.`,
    }),
    CANCELLED: (code) => ({ title: 'Đơn đã hủy', body: `Đơn ${code} đã bị hủy.` }),
  },
  TECHNICIAN: {
    ASSIGNED: (code) => ({ title: 'Bạn có đơn mới', body: `Bạn được giao đơn ${code}.` }),
    CANCELLED: (code) => ({ title: 'Đơn đã hủy', body: `Đơn ${code} bạn được giao đã bị hủy.` }),
  },
};

export const notifiesOnStatus = (audience: NotificationAudience, status: string): boolean =>
  status in BOOKING_STATUS_MESSAGES[audience];

const formatTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

const TEMPLATES: {
  [T in NotificationTemplate]: (data: NotificationData[T]) => NotificationContent;
} = {
  'account.welcome': ({ fullName }) => ({
    title: 'Chào mừng đến với HomeCare',
    body: `Xin chào ${fullName}, tài khoản của bạn đã sẵn sàng.`,
  }),
  'booking.status_changed': ({ audience, status, code }) =>
    BOOKING_STATUS_MESSAGES[audience][status]?.(code) ?? {
      title: 'Cập nhật đơn',
      body: `Đơn ${code} đã đổi trạng thái.`,
    },
  'booking.visit_reminder': ({ code, scheduledAt }) => ({
    title: 'Sắp đến lịch hẹn',
    body: `Kỹ thuật viên sẽ đến cho đơn ${code} lúc ${formatTime.format(new Date(scheduledAt))}.`,
  }),
  'booking.quote_proposed': ({ code }) => ({
    title: 'Có báo giá mới',
    body: `Đơn ${code} đã có báo giá sau khi kiểm tra, vui lòng xem và xác nhận.`,
  }),
  'device.maintenance_due': ({ deviceName }) => ({
    title: 'Đến hạn bảo trì',
    body: `${deviceName} đã đến hạn bảo trì.`,
  }),
};

export function render<T extends NotificationTemplate>(
  template: T,
  data: NotificationData[T],
): NotificationContent {
  return TEMPLATES[template](data);
}
