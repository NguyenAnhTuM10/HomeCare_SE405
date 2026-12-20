import type {
  BookingStatus,
  NotificationAudience,
  NotificationData,
  NotificationTemplate,
} from '@homecare/shared';

export interface NotificationContent {
  title: string;
  body: string;
}

/**
 * Which booking statuses each side is told about, and with what words. The event carries no
 * booking code, so the text names no booking: the client opens it from `data.bookingId`.
 */
const BOOKING_STATUS_MESSAGES: Record<
  NotificationAudience,
  Partial<Record<BookingStatus, NotificationContent>>
> = {
  CUSTOMER: {
    ASSIGNED: {
      title: 'Đã có kỹ thuật viên',
      body: 'Đơn của bạn đã được gán kỹ thuật viên.',
    },
    EN_ROUTE: {
      title: 'Kỹ thuật viên đang đến',
      body: 'Kỹ thuật viên đang trên đường đến chỗ bạn.',
    },
    ARRIVED: {
      title: 'Kỹ thuật viên đã đến',
      body: 'Kỹ thuật viên đã đến nơi.',
    },
    WORK_DONE: {
      title: 'Công việc đã làm xong',
      body: 'Kỹ thuật viên đã làm xong đơn của bạn.',
    },
    CANCELLED: { title: 'Đơn đã hủy', body: 'Đơn của bạn đã bị hủy.' },
  },
  TECHNICIAN: {
    ASSIGNED: { title: 'Bạn có đơn mới', body: 'Bạn được giao một đơn mới.' },
    CANCELLED: { title: 'Đơn đã hủy', body: 'Một đơn bạn được giao đã bị hủy.' },
  },
};

export const notifiesOnStatus = (audience: NotificationAudience, status: BookingStatus): boolean =>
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
  'booking.status_changed': ({ audience, status }) =>
    BOOKING_STATUS_MESSAGES[audience][status] ?? {
      title: 'Cập nhật đơn',
      body: 'Đơn của bạn đã đổi trạng thái.',
    },
  'booking.visit_reminder': ({ scheduledAt }) => ({
    title: 'Sắp đến lịch hẹn',
    body: `Kỹ thuật viên sẽ đến lúc ${formatTime.format(new Date(scheduledAt))}.`,
  }),
  'booking.quote_proposed': () => ({
    title: 'Có báo giá mới',
    body: 'Đơn của bạn đã có báo giá sau khi kiểm tra, vui lòng xem và xác nhận.',
  }),
  // PAY-6: hiện số tiền KTV báo thu để khách đối chiếu trước khi xác nhận.
  'payment.cash_collected': ({ amount }) => ({
    title: 'Xác nhận đã trả tiền mặt',
    body: `Kỹ thuật viên báo đã thu ${amount.toLocaleString('vi-VN')} đ. Vui lòng xác nhận bạn đã trả tiền hay chưa.`,
  }),
  // PAY-6: mỗi bên cần hướng dẫn riêng sau khi HomeCare đối soát.
  'payment.cash_decided': ({ amount, decision, recipient }) => {
    const total = `${amount.toLocaleString('vi-VN')} đ`;
    const messages = {
      CUSTOMER: {
        PAID: `HomeCare xác nhận bạn đã trả ${total} tiền mặt. Đơn đã hoàn tất.`,
        UNPAID: `HomeCare xác nhận bạn chưa trả ${total}. Vui lòng thanh toán qua ứng dụng.`,
      },
      TECHNICIAN: {
        PAID: `HomeCare xác nhận khách đã trả ${total} tiền mặt. Sổ thu nhập đã được cập nhật.`,
        UNPAID: `HomeCare xác nhận khách chưa trả ${total}. Khách sẽ thanh toán qua ứng dụng.`,
      },
    };
    return { title: 'Kết quả đối soát tiền mặt', body: messages[recipient][decision] };
  },
  'device.maintenance_due': ({ deviceName }) => ({
    title: 'Đến hạn bảo trì',
    body: `${deviceName} đã đến hạn bảo trì.`,
  }),
  'dispatch.offer_created': ({ expiresAt }) => ({
    title: 'Có việc mới',
    body: `Bạn có lời mời nhận việc mới. Nhận hoặc từ chối trước ${formatTime.format(new Date(expiresAt))}.`,
  }),
};

export function render<T extends NotificationTemplate>(
  template: T,
  data: NotificationData[T],
): NotificationContent {
  return TEMPLATES[template](data);
}
