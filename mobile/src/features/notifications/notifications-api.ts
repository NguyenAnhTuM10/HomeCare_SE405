import type { NotificationPage, NotificationPreferences, UnreadCount } from '@homecare/shared';
import { api } from '@/lib/api-client';

/** REST của thông báo (HC-44, docs/specs/notifications.md mục 4.3). Chỉ dữ liệu của người gọi. */
export const NOTIFICATION_PAGE_SIZE = 20;

/** Mới nhất trước. */
export function listNotifications(page: number) {
  const query = new URLSearchParams({
    page: String(page),
    pageSize: String(NOTIFICATION_PAGE_SIZE),
  });
  return api<NotificationPage>(`/notifications?${query}`);
}

export function getUnreadCount() {
  return api<UnreadCount>('/notifications/unread-count');
}

export function markNotificationRead(id: string) {
  return api<void>(`/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' });
}

export function markAllNotificationsRead() {
  return api<void>('/notifications/read-all', { method: 'POST' });
}

export function getNotificationPreferences() {
  return api<NotificationPreferences>('/notifications/preferences');
}

export function saveNotificationPreferences(preferences: NotificationPreferences) {
  return api<NotificationPreferences>('/notifications/preferences', {
    method: 'PUT',
    body: preferences,
  });
}
