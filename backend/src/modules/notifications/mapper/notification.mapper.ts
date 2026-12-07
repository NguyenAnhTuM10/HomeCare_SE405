import type { NotificationTemplate, NotificationView } from '@homecare/shared';
import type { Notification } from '../../../generated/prisma/client';

/** The same shape over REST and over Socket.IO */
export function toNotificationView(row: Notification): NotificationView {
  return {
    id: row.id,
    type: row.type as NotificationTemplate,
    title: row.title,
    body: row.body,
    data: row.data as Record<string, unknown> | null,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}
