import { NotificationTemplate } from '@homecare/shared';

/**
 * Màn mở ra khi bấm một thông báo, trong danh sách Chuông hay trên push (HC-93). Logic thuần để
 * test bằng jest; điều hướng thật ở `open-notification.ts`.
 */
export type NotificationTarget =
  | { pathname: '/customer/schedule'; params: { bookingId: string } }
  | { pathname: '/customer/payment'; params: { bookingId: string } }
  | { pathname: '/technician/jobs/[bookingId]'; params: { bookingId: string } }
  | { pathname: '/technician/jobs' }
  | { pathname: '/devices' };

export type NotificationRole = 'CUSTOMER' | 'TECHNICIAN';

/**
 * Nội dung bấm được của một thông báo. Thông báo trong danh sách có `type` riêng và `data`; push
 * gộp cả hai vào `data` (`type`, `notificationId`, notifications.md mục 4.5).
 */
export interface OpenableNotification {
  id: string | null;
  type: string | null;
  data: Record<string, unknown>;
}

export function fromPushData(data: Record<string, unknown>): OpenableNotification {
  return {
    id: typeof data.notificationId === 'string' ? data.notificationId : null,
    type: typeof data.type === 'string' ? data.type : null,
    data,
  };
}

/**
 * Khách: lịch hẹn mở chi tiết ở "Lịch của tôi", bảo trì mở "Thiết bị". Thợ: đơn mở chi tiết công
 * việc, đơn đã hủy mở danh sách công việc. Chào mừng và loại app chưa biết: không mở màn nào.
 */
export function notificationTarget(
  role: NotificationRole,
  notification: Pick<OpenableNotification, 'type' | 'data'>,
): NotificationTarget | null {
  const { type, data } = notification;
  const bookingId = typeof data.bookingId === 'string' && data.bookingId ? data.bookingId : null;

  switch (type) {
    case NotificationTemplate.BOOKING_STATUS_CHANGED:
    case NotificationTemplate.BOOKING_VISIT_REMINDER:
    case NotificationTemplate.BOOKING_QUOTE_PROPOSED:
      if (!bookingId) return null;
      if (role === 'CUSTOMER') return { pathname: '/customer/schedule', params: { bookingId } };
      if (data.status === 'CANCELLED') return { pathname: '/technician/jobs' };
      return { pathname: '/technician/jobs/[bookingId]', params: { bookingId } };
    case NotificationTemplate.DEVICE_MAINTENANCE_DUE:
      return role === 'CUSTOMER' ? { pathname: '/devices' } : null;
    case NotificationTemplate.PAYMENT_CASH_COLLECTED:
      // HC-105: thợ báo đã thu tiền mặt, khách mở thẳng màn thanh toán của lịch đó để xác nhận.
      return role === 'CUSTOMER' && bookingId
        ? { pathname: '/customer/payment', params: { bookingId } }
        : null;
    case NotificationTemplate.PAYMENT_CASH_DECIDED:
      // PAY-6: cả hai bên nhận kết luận, mỗi bên mở màn của mình cho cùng một lịch.
      if (!bookingId || data.recipient !== role) return null;
      return role === 'CUSTOMER'
        ? { pathname: '/customer/payment', params: { bookingId } }
        : { pathname: '/technician/jobs/[bookingId]', params: { bookingId } };
    case NotificationTemplate.DISPATCH_OFFER_CREATED:
      return role === 'TECHNICIAN' && bookingId
        ? { pathname: '/technician/jobs/[bookingId]', params: { bookingId } }
        : null;
    default:
      return null;
  }
}
