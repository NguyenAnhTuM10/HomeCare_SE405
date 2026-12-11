import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { AppConfig } from '../../../common/config/app-config';
import { MAIL_MAX_CONNECTIONS } from '../../../infra/mail';
import type { DeliveryChannel } from '../domain/notification.channels';
import {
  DeliveryWithNotification,
  NotificationRepository,
} from '../repository/notification.repository';
import { NotificationSender } from '../service/notification-sender.service';

const CHANNELS: DeliveryChannel[] = ['REALTIME', 'PUSH', 'EMAIL'];
/**
 * Deliveries claimed at once, per channel. They all start sending right away, so the lease only
 * has to outlast one send. EMAIL claims as many as the mail pool has connections: any more would
 * wait in the pool while their lease runs down, and another worker would claim and send them again.
 */
const BATCH_SIZE: Record<DeliveryChannel, number> = {
  REALTIME: 50,
  PUSH: 50,
  EMAIL: MAIL_MAX_CONNECTIONS,
};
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
 * transaction. Each channel polls on its own, so a slow SMTP server holds up emails only.
 * At-least-once: clients may see a notification twice.
 */
@Injectable()
export class NotificationDispatcher implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(NotificationDispatcher.name);
  private timer: NodeJS.Timeout | null = null;
  private readonly running = new Set<DeliveryChannel>();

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

  /**
   * Public for tests. Polls one channel, or all of them. Returns how many deliveries were done
   * (sent or skipped).
   */
  async tick(channel?: DeliveryChannel): Promise<number> {
    if (!channel) {
      const done = await Promise.all(CHANNELS.map((each) => this.tick(each)));
      return done.reduce((total, count) => total + count, 0);
    }
    if (this.running.has(channel)) return 0;
    this.running.add(channel);
    try {
      return await this.sendDue(channel);
    } catch (err) {
      this.logger.error({ err, channel }, 'Notification dispatcher tick failed');
      return 0;
    } finally {
      this.running.delete(channel);
    }
  }

  /** Keeps claiming while a full batch comes back, so a backlog does not wait for the next tick. */
  private async sendDue(channel: DeliveryChannel): Promise<number> {
    const limit = BATCH_SIZE[channel];
    let done = 0;
    for (;;) {
      const claimed = await this.notifications.claimDueDeliveries(channel, limit, LEASE_SECONDS);
      // In parallel: one slow push or email must not hold up the others in the batch
      const results = await Promise.all(claimed.map((delivery) => this.deliver(delivery)));
      done += results.filter(Boolean).length;
      if (claimed.length < limit) return done;
    }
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
      const recorded =
        outcome.status === 'SENT'
          ? await this.notifications.markDeliverySent(id, attempts)
          : await this.notifications.markDeliverySkipped(id, attempts, outcome.reason);
      if (!recorded) this.logLostClaim(id, channel);
      return recorded;
    } catch (err) {
      this.logger.warn({ err, deliveryId: id, channel }, 'Notification delivery failed');
      const recorded = await this.notifications.markDeliveryFailed(
        id,
        attempts,
        attempts >= MAX_ATTEMPTS ? 'FAILED' : 'PENDING',
        new Date(Date.now() + retryDelayMs(channel, attempts)),
        String(err).slice(0, 1000),
      );
      if (!recorded) this.logLostClaim(id, channel);
      return false;
    }
  }

  private logLostClaim(deliveryId: string, channel: DeliveryChannel): void {
    this.logger.warn(
      { deliveryId, channel },
      'Delivery was claimed again while it was being sent; this result is dropped',
    );
  }
}
