import { Injectable } from '@nestjs/common';
import type {
  ListNotificationsQuery,
  NotificationData,
  NotificationPage,
  NotificationPreferences,
  NotificationTemplate,
} from '@homecare/shared';
import { AppException } from '../../common/http/app.exception';
import { DbClient, PrismaService } from '../../common/prisma/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { render } from './notification.templates';
import { toNotificationView } from './notification.view';

export interface SendOptions {
  /** Unique across all modules. A second `send` with the same key does nothing. */
  dedupeKey?: string;
  /** Write inside the caller's transaction, so it commits or rolls back with the state change */
  tx?: DbClient;
}

const preferenceSelect = { visitReminder: true, quote: true, maintenanceDue: true } as const;

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Stores the notification and queues it for the worker's dispatcher. */
  async send<T extends NotificationTemplate>(
    userId: string,
    template: T,
    data: NotificationData[T],
    options: SendOptions = {},
  ): Promise<void> {
    const write = async (db: DbClient) => {
      // ON CONFLICT DO NOTHING: catching a unique violation would abort the caller's transaction
      const [created] = await db.notification.createManyAndReturn({
        data: [
          {
            userId,
            type: template,
            ...render(template, data),
            data: data as Prisma.InputJsonObject,
            dedupeKey: options.dedupeKey,
          },
        ],
        skipDuplicates: true,
        select: { id: true },
      });
      if (!created) return;
      await db.notificationDelivery.create({
        data: { notificationId: created.id, channel: 'REALTIME' },
      });
    };
    await (options.tx ? write(options.tx) : this.prisma.$transaction(write));
  }

  async list(userId: string, query: ListNotificationsQuery): Promise<NotificationPage> {
    const where = { userId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.notification.count({ where }),
    ]);
    return {
      items: rows.map(toNotificationView),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  unreadCount(userId: string): Promise<number> {
    return this.prisma.notification.count({ where: { userId, readAt: null } });
  }

  /** Someone else's notification answers NOT_FOUND, like a missing one. */
  async markRead(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
    if (count === 0 && (await this.prisma.notification.count({ where: { id, userId } })) === 0) {
      throw AppException.notFound('Không tìm thấy thông báo');
    }
  }

  async markAllRead(userId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
  }

  async getPreferences(userId: string): Promise<NotificationPreferences> {
    const saved = await this.prisma.notificationPreference.findUnique({
      where: { userId },
      select: preferenceSelect,
    });
    return saved ?? { visitReminder: true, quote: true, maintenanceDue: true };
  }

  setPreferences(
    userId: string,
    preferences: NotificationPreferences,
  ): Promise<NotificationPreferences> {
    return this.prisma.notificationPreference.upsert({
      where: { userId },
      create: { userId, ...preferences },
      update: preferences,
      select: preferenceSelect,
    });
  }

  /** One token per session; a token that moves to a new session leaves the old one. */
  async registerPushToken(userId: string, sessionId: string, token: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.pushToken.deleteMany({ where: { token, sessionId: { not: sessionId } } }),
      this.prisma.pushToken.upsert({
        where: { sessionId },
        create: { sessionId, userId, token },
        update: { userId, token },
      }),
    ]);
  }

  async removePushToken(sessionId: string): Promise<void> {
    await this.prisma.pushToken.deleteMany({ where: { sessionId } });
  }
}
