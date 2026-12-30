import { Injectable } from '@nestjs/common';
import type {
  ListNotificationsQuery,
  NotificationData,
  NotificationPage,
  NotificationPreferences,
  NotificationTemplate,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { DbClient, PrismaService } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';
import { channelsFor, preferenceFor } from '../domain/notification.channels';
import { render } from '../domain/notification.templates';
import { toNotificationView } from '../mapper/notification.mapper';
import { NotificationSettingsRepository } from '../repository/notification-settings.repository';
import { NotificationRepository } from '../repository/notification.repository';

export interface SendOptions {
  /** Unique across all modules. A second `send` with the same key does nothing. */
  dedupeKey?: string;
  /** Write inside the caller's transaction, so it commits or rolls back with the state change */
  tx?: DbClient;
}

const DEFAULT_PREFERENCES: NotificationPreferences = {
  visitReminder: true,
  quote: true,
  maintenanceDue: true,
};

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationRepository,
    private readonly settings: NotificationSettingsRepository,
  ) {}

  /**
   * Stores the notification and queues one delivery per channel (spec section 4.2) for the worker's
   * dispatcher. A kind the user switched off gets no push or email, only the in-app entry.
   */
  async send<T extends NotificationTemplate>(
    userId: string,
    template: T,
    data: NotificationData[T],
    options: SendOptions = {},
  ): Promise<void> {
    const write = async (tx: DbClient) => {
      const id = await this.notifications.createIfNew(
        {
          userId,
          type: template,
          ...render(template, data),
          data: data as Prisma.InputJsonObject,
          dedupeKey: options.dedupeKey,
        },
        tx,
      );
      if (!id) return;
      const preference = preferenceFor(template);
      const preferences = preference ? await this.settings.findPreferences(userId, tx) : null;
      await this.notifications.addDeliveries(id, channelsFor(template, preferences), tx);
    };
    await (options.tx ? write(options.tx) : this.prisma.$transaction(write));
  }

  /** Số tin về các bài này mỗi người đã nhận gần đây, để bên gửi tự chặn dồn dập. */
  countByPost(
    userIds: string[],
    templates: NotificationTemplate[],
    postIds: string[],
    since: Date,
  ): Promise<Map<string, number>> {
    if (!userIds.length || !postIds.length) return Promise.resolve(new Map());
    return this.notifications.countByPost(userIds, templates, postIds, since);
  }

  // Hồ sơ shop dùng thông báo trong app và hàng đợi sẵn có của worker.
  async sendShopDecision(
    userId: string,
    data: { applicationId: string; shopId: string | null; status: 'APPROVED' | 'REJECTED' },
    dedupeKey: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const approved = data.status === 'APPROVED';
      const id = await this.notifications.createIfNew(
        {
          userId,
          type: 'shop.application_decided',
          title: approved ? 'Gian hàng đã được duyệt' : 'Hồ sơ mở gian hàng chưa được duyệt',
          body: approved
            ? 'Bạn có thể bắt đầu đăng sản phẩm trong gian hàng.'
            : 'Mở hồ sơ để xem lý do và nộp lại.',
          data,
          dedupeKey,
        },
        tx,
      );
      if (id) await this.notifications.addDeliveries(id, ['REALTIME', 'PUSH'], tx);
    });
  }

  async list(userId: string, query: ListNotificationsQuery): Promise<NotificationPage> {
    const [rows, total] = await this.notifications.findPage(
      userId,
      (query.page - 1) * query.pageSize,
      query.pageSize,
    );
    return {
      items: rows.map(toNotificationView),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  unreadCount(userId: string): Promise<number> {
    return this.notifications.countUnread(userId);
  }

  /** Someone else's notification answers NOT_FOUND, like a missing one. */
  async markRead(userId: string, id: string): Promise<void> {
    const changed = await this.notifications.markRead(userId, id);
    if (changed === 0 && !(await this.notifications.existsForUser(userId, id))) {
      throw AppException.notFound('Không tìm thấy thông báo');
    }
  }

  markAllRead(userId: string): Promise<void> {
    return this.notifications.markAllRead(userId);
  }

  async getPreferences(userId: string): Promise<NotificationPreferences> {
    return (await this.settings.findPreferences(userId)) ?? DEFAULT_PREFERENCES;
  }

  setPreferences(
    userId: string,
    preferences: NotificationPreferences,
  ): Promise<NotificationPreferences> {
    return this.settings.savePreferences(userId, preferences);
  }

  registerPushToken(userId: string, sessionId: string, token: string): Promise<void> {
    return this.settings.savePushToken(userId, sessionId, token);
  }

  removePushToken(sessionId: string): Promise<void> {
    return this.settings.deletePushToken(sessionId);
  }
}
