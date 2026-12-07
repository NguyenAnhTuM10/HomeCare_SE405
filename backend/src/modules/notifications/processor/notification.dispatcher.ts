import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ServerEvent } from '@homecare/shared';
import { AppConfig } from '../../../common/config/app-config';
import { RealtimeEmitter } from '../../realtime';
import { toNotificationView } from '../mapper/notification.mapper';
import { NotificationRepository } from '../repository/notification.repository';

const BATCH_SIZE = 50;
/** After this many failed sends the delivery is FAILED and not tried again. */
export const MAX_ATTEMPTS = 5;
/** How long a claimed delivery is hidden from other workers; it comes back if this one dies. */
const LEASE_SECONDS = 60;

/**
 * Sends pending deliveries (worker). Polls on a timer like the outbox relay, not through BullMQ.
 * Claiming is one short statement with SKIP LOCKED, and the sending happens outside any
 * transaction. At-least-once: clients may see a notification twice.
 */
@Injectable()
export class NotificationDispatcher implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(NotificationDispatcher.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly notifications: NotificationRepository,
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
    const claimed = await this.notifications.claimDueDeliveries(BATCH_SIZE, LEASE_SECONDS);
    if (claimed.length === 0) return 0;

    const deliveries = await this.notifications.findDeliveries(claimed);

    let sent = 0;
    for (const { id, attempts, notification } of deliveries) {
      try {
        await this.realtime.emitToUser(
          notification.userId,
          ServerEvent.NOTIFICATION_CREATED,
          toNotificationView(notification),
        );
        await this.notifications.markDeliverySent(id);
        sent += 1;
      } catch (err) {
        this.logger.warn({ err, deliveryId: id }, 'Notification delivery failed');
        await this.notifications.markDeliveryFailed(
          id,
          attempts >= MAX_ATTEMPTS ? 'FAILED' : 'PENDING',
          // 2s, 4s, 8s, 16s
          new Date(Date.now() + 2 ** attempts * 1000),
          String(err).slice(0, 1000),
        );
      }
    }
    return sent;
  }
}
