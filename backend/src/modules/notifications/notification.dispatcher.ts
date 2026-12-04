import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ServerEvent } from '@homecare/shared';
import { AppConfig } from '../../common/config/app-config';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RealtimeEmitter } from '../realtime';
import { toNotificationView } from './notification.view';

const BATCH_SIZE = 50;
/** After this many failed sends the delivery is FAILED and not tried again. */
export const MAX_ATTEMPTS = 5;
/** How long a claimed delivery is hidden from other workers; it comes back if this one dies. */
const LEASE_SECONDS = 60;

/**
 * Sends pending deliveries (worker). Claiming is one short statement with SKIP LOCKED, and the
 * sending happens outside any transaction. At-least-once: clients may see a notification twice.
 */
@Injectable()
export class NotificationDispatcher implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(NotificationDispatcher.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeEmitter,
    private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(), this.config.get('OUTBOX_POLL_MS'));
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Public for tests. Returns how many deliveries were sent. */
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.sendDue();
    } catch (err) {
      this.logger.error({ err }, 'Notification dispatcher tick failed');
      return 0;
    } finally {
      this.running = false;
    }
  }

  private async sendDue(): Promise<number> {
    const claimed = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE notification_deliveries
      SET attempts = attempts + 1,
          next_attempt_at = now() + ${LEASE_SECONDS} * interval '1 second'
      WHERE id IN (
        SELECT id FROM notification_deliveries
        WHERE status = 'PENDING' AND next_attempt_at <= now()
        ORDER BY next_attempt_at
        LIMIT ${BATCH_SIZE}
        FOR UPDATE SKIP LOCKED)
      RETURNING id`;
    if (claimed.length === 0) return 0;

    const deliveries = await this.prisma.notificationDelivery.findMany({
      where: { id: { in: claimed.map((row) => row.id) } },
      include: { notification: true },
      orderBy: { createdAt: 'asc' },
    });

    let sent = 0;
    for (const { id, attempts, notification } of deliveries) {
      try {
        await this.realtime.emitToUser(
          notification.userId,
          ServerEvent.NOTIFICATION_CREATED,
          toNotificationView(notification),
        );
        await this.prisma.notificationDelivery.update({
          where: { id },
          data: { status: 'SENT', lastError: null },
        });
        sent += 1;
      } catch (err) {
        this.logger.warn({ err, deliveryId: id }, 'Notification delivery failed');
        await this.prisma.notificationDelivery.update({
          where: { id },
          data: {
            status: attempts >= MAX_ATTEMPTS ? 'FAILED' : 'PENDING',
            // 2s, 4s, 8s, 16s
            nextAttemptAt: new Date(Date.now() + 2 ** attempts * 1000),
            lastError: String(err).slice(0, 1000),
          },
        });
      }
    }
    return sent;
  }
}
