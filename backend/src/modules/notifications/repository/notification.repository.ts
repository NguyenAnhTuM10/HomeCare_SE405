import { Injectable } from '@nestjs/common';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type {
  DeliveryStatus,
  Notification,
  NotificationChannel,
  NotificationDelivery,
  Prisma,
} from '../../../generated/prisma/client';

export interface NewNotification {
  userId: string;
  type: string;
  title: string;
  body: string;
  data: Prisma.InputJsonObject;
  dedupeKey?: string;
}

export type DeliveryWithNotification = NotificationDelivery & { notification: Notification };

/** Notifications and their deliveries. The only place in the module that queries these tables. */
@Injectable()
export class NotificationRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * ON CONFLICT DO NOTHING on `dedupeKey`: catching a unique violation would abort the caller's
   * transaction. Returns null when a notification with the same key already exists.
   */
  async createIfNew(input: NewNotification, tx: DbClient = this.prisma): Promise<string | null> {
    const [created] = await tx.notification.createManyAndReturn({
      data: [input],
      skipDuplicates: true,
      select: { id: true },
    });
    return created?.id ?? null;
  }

  async addDeliveries(
    notificationId: string,
    channels: NotificationChannel[],
    tx: DbClient = this.prisma,
  ): Promise<void> {
    await tx.notificationDelivery.createMany({
      data: channels.map((channel) => ({ notificationId, channel })),
    });
  }

  findPage(userId: string, skip: number, take: number): Promise<[Notification[], number]> {
    const where = { userId };
    return this.prisma.$transaction([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take,
      }),
      this.prisma.notification.count({ where }),
    ]);
  }

  countUnread(userId: string): Promise<number> {
    return this.prisma.notification.count({ where: { userId, readAt: null } });
  }

  /** Returns how many rows changed: 0 when already read, missing or someone else's. */
  async markRead(userId: string, id: string): Promise<number> {
    const { count } = await this.prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
    return count;
  }

  async existsForUser(userId: string, id: string): Promise<boolean> {
    return (await this.prisma.notification.count({ where: { id, userId } })) > 0;
  }

  async markAllRead(userId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
  }

  /**
   * Claims due deliveries in one short statement with SKIP LOCKED and hides them for
   * `leaseSeconds`, so a delivery comes back if the worker that claimed it dies.
   */
  async claimDueDeliveries(limit: number, leaseSeconds: number): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE notification_deliveries
      SET attempts = attempts + 1,
          next_attempt_at = now() + ${leaseSeconds} * interval '1 second'
      WHERE id IN (
        SELECT id FROM notification_deliveries
        WHERE status = 'PENDING' AND next_attempt_at <= now()
        ORDER BY next_attempt_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED)
      RETURNING id`;
    return rows.map((row) => row.id);
  }

  findDeliveries(ids: string[]): Promise<DeliveryWithNotification[]> {
    return this.prisma.notificationDelivery.findMany({
      where: { id: { in: ids } },
      include: { notification: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async markDeliverySent(id: string): Promise<void> {
    await this.prisma.notificationDelivery.update({
      where: { id },
      data: { status: 'SENT', lastError: null },
    });
  }

  /** Nothing to send to (no device, no email): done, with the reason kept in `lastError`. */
  async markDeliverySkipped(id: string, reason: string): Promise<void> {
    await this.prisma.notificationDelivery.update({
      where: { id },
      data: { status: 'SKIPPED', lastError: reason },
    });
  }

  async markDeliveryFailed(
    id: string,
    status: Extract<DeliveryStatus, 'PENDING' | 'FAILED'>,
    nextAttemptAt: Date,
    lastError: string,
  ): Promise<void> {
    await this.prisma.notificationDelivery.update({
      where: { id },
      data: { status, nextAttemptAt, lastError },
    });
  }
}
