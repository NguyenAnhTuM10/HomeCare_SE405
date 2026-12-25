import { router } from 'expo-router';
import { markNotificationRead } from './notifications-api';
import {
  fromPushData,
  notificationTarget,
  type NotificationRole,
  type OpenableNotification,
} from './notification-target';
import { openTab } from '@/lib/navigation';

const tabTargets = new Set<string>([
  '/customer/schedule',
  '/customer/payment',
  '/customer/booking',
]);

/** Mở màn liên quan của thông báo. Trả `false` khi thông báo không có màn nào để mở. */
export function goToNotificationTarget(
  role: NotificationRole,
  notification: Pick<OpenableNotification, 'type' | 'data'>,
): boolean {
  const target = notificationTarget(role, notification);
  if (!target) return false;
  // Lịch hẹn, thanh toán và đặt lịch là màn trên thanh tab; còn lại là màn con, bấm Quay lại về danh sách thông báo.
  if (tabTargets.has(target.pathname)) openTab(target);
  else router.navigate(target);
  return true;
}

/**
 * Người dùng bấm push: đánh dấu đã đọc (lỗi thì bỏ qua, thông báo vẫn chưa đọc trong danh sách) và
 * mở màn liên quan, không có thì mở màn Chuông.
 */
export function openPushNotification(role: NotificationRole, data: Record<string, unknown>): void {
  const notification = fromPushData(data);
  if (notification.id) void markNotificationRead(notification.id).catch(() => undefined);
  if (goToNotificationTarget(role, notification)) return;
  router.navigate(role === 'TECHNICIAN' ? '/technician/notifications' : '/customer/notifications');
}
