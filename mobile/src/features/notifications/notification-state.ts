import { NotificationTemplate, type NotificationView } from '@homecare/shared';

/**
 * Logic thuần của màn Chuông (HC-93), không phụ thuộc React Native để test bằng jest.
 * Thứ tự giống server: mới nhất trước theo `(createdAt, id)`.
 */
function newestFirst(a: NotificationView, b: NotificationView): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/**
 * Gộp trang mới tải hoặc thông báo từ socket vào danh sách đang có. Một thông báo có thể đến hai
 * lần (socket rồi REST, hoặc trang sau lặp lại vì có thông báo mới chen lên đầu): gộp theo id,
 * đã đọc ở bản nào thì giữ đã đọc.
 */
export function mergeNotifications(
  current: NotificationView[],
  incoming: NotificationView[],
): NotificationView[] {
  const byId = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) {
    const existing = byId.get(item.id);
    byId.set(
      item.id,
      existing?.readAt && !item.readAt ? { ...item, readAt: existing.readAt } : item,
    );
  }
  return [...byId.values()].sort(newestFirst);
}

/** Đánh dấu một thông báo đã đọc trên máy; đã đọc rồi thì giữ nguyên `readAt` cũ như server. */
export function markReadLocally(
  items: NotificationView[],
  id: string,
  readAt: string,
): NotificationView[] {
  return items.map((item) => (item.id === id && !item.readAt ? { ...item, readAt } : item));
}

export function markAllReadLocally(items: NotificationView[], readAt: string): NotificationView[] {
  return items.map((item) => (item.readAt ? item : { ...item, readAt }));
}

/** Màu chấm và nhãn nhỏ phía trên tiêu đề, như danh sách Chuông của prototype. */
export type NotificationTone = 'rose' | 'amber' | 'sky' | 'emerald' | 'slate';

export function presentNotification(item: Pick<NotificationView, 'type' | 'data'>): {
  label: string;
  tone: NotificationTone;
} {
  switch (item.type) {
    case NotificationTemplate.BOOKING_STATUS_CHANGED:
      return {
        label: item.data?.audience === 'TECHNICIAN' ? 'Công việc' : 'Lịch hẹn',
        tone: item.data?.status === 'CANCELLED' ? 'rose' : 'sky',
      };
    case NotificationTemplate.BOOKING_VISIT_REMINDER:
      return { label: 'Nhắc lịch', tone: 'amber' };
    case NotificationTemplate.BOOKING_QUOTE_PROPOSED:
      return { label: 'Báo giá', tone: 'emerald' };
    case NotificationTemplate.DEVICE_MAINTENANCE_DUE:
      return { label: 'Bảo trì', tone: 'amber' };
    case NotificationTemplate.PAYMENT_CASH_COLLECTED:
      return { label: 'Thanh toán', tone: 'amber' };
    case NotificationTemplate.PAYMENT_CASH_DECIDED:
      // PAY-6: nhãn theo người nhận, nội dung kết luận do server gửi như các thông báo khác.
      return {
        label: item.data?.recipient === 'TECHNICIAN' ? 'Thu tiền' : 'Thanh toán',
        tone: item.data?.decision === 'PAID' ? 'emerald' : 'amber',
      };
    case NotificationTemplate.ACCOUNT_WELCOME:
      return { label: 'Tài khoản', tone: 'slate' };
    case NotificationTemplate.DISPATCH_OFFER_CREATED:
      return { label: 'Việc mới', tone: 'sky' };
    default:
      return { label: 'Thông báo', tone: 'slate' };
  }
}

const dayFormat = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const timeFormat = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** Giờ Việt Nam: "08:05" nếu là hôm nay, "08:05 · 17/12/2026" nếu là ngày khác. */
export function formatNotificationTime(createdAt: string, now: Date = new Date()): string {
  const at = new Date(createdAt);
  const time = timeFormat.format(at);
  const day = dayFormat.format(at);
  return day === dayFormat.format(now) ? time : `${time} · ${day}`;
}

/** Số trên chuông: quá 9 thì hiện "9+" như prototype. */
export function badgeText(count: number): string {
  return count > 9 ? '9+' : String(count);
}
