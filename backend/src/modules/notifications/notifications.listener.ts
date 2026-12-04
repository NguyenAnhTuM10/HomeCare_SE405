import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { NotificationAudience } from '@homecare/shared';
import type { OutboxDeliveryMeta } from '../../common/outbox/outbox.relay';
import { notifiesOnStatus } from './notification.templates';
import { NotificationsService } from './notifications.service';

interface UserRegisteredPayload {
  userId: string;
  fullName: string;
}

/** What the booking module has to emit (HC-18): it carries everything needed to notify. */
export interface BookingStatusChangedPayload {
  bookingId: string;
  code: string;
  from: string;
  to: string;
  customerId: string;
  technicianId: string | null;
}

/**
 * Outbox consumers (worker). Delivery is at-least-once, so every `send` carries a key made of the
 * event and the recipient. `suppressErrors: false` keeps a failed event unpublished for a retry.
 */
@Injectable()
export class NotificationsListener {
  constructor(private readonly notifications: NotificationsService) {}

  @OnEvent('identity.user_registered', { suppressErrors: false })
  async onUserRegistered(
    { userId, fullName }: UserRegisteredPayload,
    { eventId }: OutboxDeliveryMeta,
  ): Promise<void> {
    await this.notifications.send(
      userId,
      'account.welcome',
      { fullName },
      { dedupeKey: `${eventId}:${userId}` },
    );
  }

  @OnEvent('booking.status_changed', { suppressErrors: false })
  async onBookingStatusChanged(
    event: BookingStatusChangedPayload,
    { eventId }: OutboxDeliveryMeta,
  ): Promise<void> {
    const recipients: [string | null, NotificationAudience][] = [
      [event.customerId, 'CUSTOMER'],
      [event.technicianId, 'TECHNICIAN'],
    ];
    for (const [userId, audience] of recipients) {
      if (!userId || !notifiesOnStatus(audience, event.to)) continue;
      await this.notifications.send(
        userId,
        'booking.status_changed',
        { bookingId: event.bookingId, code: event.code, status: event.to, audience },
        { dedupeKey: `${eventId}:${userId}` },
      );
    }
  }
}
