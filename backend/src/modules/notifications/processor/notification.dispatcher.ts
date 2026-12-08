import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { AppConfig } from '../../../common/config/app-config';
import type { DeliveryChannel } from '../domain/notification.channels';
import {
  DeliveryWithNotification,
  NotificationRepository,
} from '../repository/notification.repository';
import { NotificationSender } from '../service/notification-sender.service';

const BATCH_SIZE = 50;
/** After this many failed sends the delivery is FAILED and not tried again. */
export const MAX_ATTEMPTS = 5;
/** How long a claimed delivery is hidden from other workers; it comes back if this one dies. */
const LEASE_SECONDS = 60;

/**
 * Wait before the next attempt. REALTIME (Redis): 2, 4, 8, 16 s. PUSH and EMAIL depend on Expo or
 * an SMTP server, whose outages last minutes: 30 s, 1, 2, 4 min, so about 7 min before FAILED.
 */
export const retryDelayMs = (channel: DeliveryChannel, attempts: number): number =>
  (channel === 'REALTIME' ? 1_000 : 15_000) * 2 ** attempts;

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
    private readonly sender: NotificationSender,
    private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(), this.config.get('OUTBOX_POLL_MS'));
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Public for tests. Returns how many deliveries were done (sent or skipped). */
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

    // In parallel: the lease covers the whole batch, and one slow push or email must not hold up
    // the others (or the in-app REALTIME ones) past it, or another worker could send them again.
    const results = await Promise.all(deliveries.map((delivery) => this.deliver(delivery)));
    return results.filter(Boolean).length;
  }

  /** Returns true when the delivery is done (sent or skipped), false when it will be retried. */
  private async deliver({
    id,
    channel,
    attempts,
    notification,
  }: DeliveryWithNotification): Promise<boolean> {
    try {
      const outcome = await this.sender.deliver(channel, notification);
      if (outcome.status === 'SENT') await this.notifications.markDeliverySent(id);
      else await this.notifications.markDeliverySkipped(id, outcome.reason);
      return true;
    } catch (err) {
      this.logger.warn({ err, deliveryId: id, channel }, 'Notification delivery failed');
      await this.notifications.markDeliveryFailed(
        id,
        attempts >= MAX_ATTEMPTS ? 'FAILED' : 'PENDING',
        new Date(Date.now() + retryDelayMs(channel, attempts)),
        String(err).slice(0, 1000),
      );
      return false;
    }
  }
}
