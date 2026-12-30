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

/**
 * A claimed delivery. Its `attempts` is the number of the claim that returned it: pass it back
 * to the `markDelivery*` methods, which only apply while that claim is still the latest.
 */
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

  /**
   * Mỗi người đã nhận bao nhiêu tin `types` nói về các bài `postIds` kể từ `since`. Một truy vấn cho cả lô.
   */
  async countByPost(
    userIds: string[],
    types: string[],
    postIds: string[],
    since: Date,
  ): Promise<Map<string, number>> {
    const rows = await this.prisma.$queryRaw<Array<{ userId: string; total: number }>>`
      SELECT user_id AS "userId", count(*)::int AS total FROM notifications
      WHERE user_id = ANY(${userIds}::uuid[]) AND created_at >= ${since}
        AND type = ANY(${types}::text[]) AND data->>'postId' = ANY(${postIds}::text[])
      GROUP BY user_id`;
    return new Map(rows.map((row) => [row.userId, row.total]));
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
   * Claims due deliveries of one channel in one short statement with SKIP LOCKED and hides them
   * for `leaseSeconds`, so a delivery comes back if the worker that claimed it dies. Each claim
   * adds 1 to `attempts`, and the returned rows carry the number of this claim.
   */
  async claimDueDeliveries(
    channel: NotificationChannel,
    limit: number,
    leaseSeconds: number,
  ): Promise<DeliveryWithNotification[]> {
    const claimed = await this.prisma.$queryRaw<Array<{ id: string; attempts: number }>>`
      UPDATE notification_deliveries
      SET attempts = attempts + 1,
          next_attempt_at = now() + ${leaseSeconds} * interval '1 second'
      WHERE id IN (
        SELECT id FROM notification_deliveries
        WHERE status = 'PENDING' AND channel = ${channel}::"NotificationChannel"
          AND next_attempt_at <= now()
        ORDER BY next_attempt_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED)
      RETURNING id, attempts`;
    if (claimed.length === 0) return [];

    // `attempts` is read from the claim, not from this query: another worker may have claimed
    // the row again in between
    const attempts = new Map(claimed.map((row) => [row.id, row.attempts]));
    const deliveries = await this.prisma.notificationDelivery.findMany({
      where: { id: { in: [...attempts.keys()] } },
      include: { notification: true },
      orderBy: { createdAt: 'asc' },
    });
    return deliveries.map((delivery) => ({
      ...delivery,
      attempts: attempts.get(delivery.id) ?? delivery.attempts,
    }));
  }

  /**
   * The three methods below return false when the claim is no longer the latest (the lease ran
   * out and another worker claimed the delivery): their result is dropped, so a late attempt never
   * overwrites what the newer one recorded.
   */
  async markDeliverySent(id: string, attempts: number): Promise<boolean> {
    return this.updateClaimed(id, attempts, { status: 'SENT', lastError: null });
  }

  /** Nothing to send to (no device, no email): done, with the reason kept in `lastError`. */
  async markDeliverySkipped(id: string, attempts: number, reason: string): Promise<boolean> {
    return this.updateClaimed(id, attempts, { status: 'SKIPPED', lastError: reason });
  }

  async markDeliveryFailed(
    id: string,
    attempts: number,
    status: Extract<DeliveryStatus, 'PENDING' | 'FAILED'>,
    nextAttemptAt: Date,
    lastError: string,
  ): Promise<boolean> {
    return this.updateClaimed(id, attempts, { status, nextAttemptAt, lastError });
  }

  private async updateClaimed(
    id: string,
    attempts: number,
    data: Prisma.NotificationDeliveryUpdateManyMutationInput,
  ): Promise<boolean> {
    const { count } = await this.prisma.notificationDelivery.updateMany({
      where: { id, attempts },
      data,
    });
    return count > 0;
  }
}
