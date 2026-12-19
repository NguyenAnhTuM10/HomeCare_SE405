import { Injectable } from '@nestjs/common';
import { ServerEvent } from '@homecare/shared';
import { MailService } from '../../../infra/mail';
import type { Notification } from '../../../generated/prisma/client';
import { UserDirectoryService } from '../../identity';
import { RealtimeEmitter } from '../../realtime';
import { ExpoPushClient, PushTicket } from '../client/expo-push.client';
import { pushOptionsFor, type DeliveryChannel } from '../domain/notification.channels';
import { toNotificationView } from '../mapper/notification.mapper';
import { NotificationSettingsRepository } from '../repository/notification-settings.repository';

export type DeliveryOutcome = { status: 'SENT' } | { status: 'SKIPPED'; reason: string };

const SENT: DeliveryOutcome = { status: 'SENT' };
const skipped = (reason: string): DeliveryOutcome => ({ status: 'SKIPPED', reason });

const isGone = (ticket: PushTicket | undefined) =>
  ticket?.status === 'error' && ticket.details?.error === 'DeviceNotRegistered';

/**
 * Sends one notification over one channel (worker). Throws when the delivery should be retried;
 * the dispatcher owns retries. Never logs push tokens or email addresses.
 */
@Injectable()
export class NotificationSender {
  constructor(
    private readonly realtime: RealtimeEmitter,
    private readonly push: ExpoPushClient,
    private readonly mail: MailService,
    private readonly users: UserDirectoryService,
    private readonly settings: NotificationSettingsRepository,
  ) {}

  async deliver(channel: DeliveryChannel, notification: Notification): Promise<DeliveryOutcome> {
    switch (channel) {
      case 'REALTIME':
        await this.realtime.emitToUser(
          notification.userId,
          ServerEvent.NOTIFICATION_CREATED,
          toNotificationView(notification),
        );
        return SENT;
      case 'PUSH':
        return this.sendPush(notification);
      case 'EMAIL':
        return this.sendEmail(notification);
    }
  }

  /**
   * To every device of a session that is still signed in. Tokens of ended sessions are deleted
   * (an ended session never comes back), and so are tokens Expo reports as DeviceNotRegistered.
   */
  private async sendPush(notification: Notification): Promise<DeliveryOutcome> {
    // An offer nobody can answer any more is not worth a push (HC-97)
    const options = pushOptionsFor(notification.type, notification.data, Date.now());
    if (!options) return skipped('Offer expired');
    const [tokens, activeSessions] = await Promise.all([
      this.settings.findPushTokens(notification.userId),
      this.users.activeSessionIds(notification.userId),
    ]);
    const active = new Set(activeSessions);
    const targets = tokens.filter((target) => active.has(target.sessionId));
    const ended = tokens.filter((target) => !active.has(target.sessionId));
    if (ended.length > 0) await this.settings.deletePushTokens(ended);
    if (targets.length === 0) return skipped('No signed-in device with a push token');

    // What the app needs to open the right screen on tap (spec section 4.4)
    const data = {
      ...(notification.data as Record<string, unknown> | null),
      notificationId: notification.id,
      type: notification.type,
    };
    const tickets = await this.push.send(
      targets.map(({ token }) => ({
        to: token,
        title: notification.title,
        body: notification.body,
        data,
        ...options,
      })),
    );

    const gone = targets.filter((_, i) => isGone(tickets[i]));
    if (gone.length > 0) await this.settings.deletePushTokens(gone);
    // One device got it: done. A retry would push twice to the devices that already have it.
    if (tickets.some((ticket) => ticket.status === 'ok')) return SENT;

    // No device got it: retry, unless every device is gone
    const errors = tickets.flatMap((ticket) =>
      ticket.status === 'error' && !isGone(ticket) ? [ticket.details?.error ?? 'Unknown'] : [],
    );
    if (errors.length > 0) throw new Error(`Expo push refused: ${errors.join(', ')}`);
    return skipped('Every device is no longer registered');
  }

  private async sendEmail(notification: Notification): Promise<DeliveryOutcome> {
    const contact = await this.users.getContact(notification.userId);
    if (!contact?.email) return skipped('No email address');
    await this.mail.send({
      to: contact.email,
      subject: notification.title,
      text: notification.body,
    });
    return SENT;
  }
}
