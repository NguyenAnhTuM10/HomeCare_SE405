import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  paymentCashCollectedSchema,
  paymentCashDecidedSchema,
  type BookingStatusChanged,
  type DispatchOfferCreated,
  type NotificationAudience,
} from '@homecare/shared';
import type { OutboxDeliveryMeta } from '../../../common/outbox/outbox.relay';
import { notifiesOnStatus } from '../domain/notification.templates';
import { NotificationsService } from '../service/notifications.service';

interface UserRegisteredPayload {
  userId: string;
  fullName: string;
}

/**
 * Outbox consumers (worker). Delivery is at-least-once, so every `send` carries a key made of the
 * event and the recipient. `suppressErrors: false` keeps a failed event unpublished for a retry.
 */
@Injectable()
export class NotificationsListener {
  constructor(private readonly notifications: NotificationsService) {}

  // PAY-6: khách cần xác nhận khoản đã thu. Cùng eventId chỉ lưu một thông báo khi Outbox phát lại.
  @OnEvent('payment.cash_collected', { suppressErrors: false })
  async onCashCollected(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    const { bookingId, customerId, amount } = paymentCashCollectedSchema.parse(event);
    await this.notifications.send(
      customerId,
      'payment.cash_collected',
      { bookingId, amount },
      { dedupeKey: `${eventId}:${customerId}` },
    );
  }

  // PAY-6: báo cả hai bên, giữ khóa riêng mỗi người để phát lại an toàn khi một lần gửi thất bại.
  @OnEvent('payment.cash_decided', { suppressErrors: false })
  async onCashDecided(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    const { bookingId, customerId, technicianId, amount, decision } =
      paymentCashDecidedSchema.parse(event);
    const recipients = [
      [customerId, 'CUSTOMER'],
      [technicianId, 'TECHNICIAN'],
    ] as const;
    for (const [userId, recipient] of recipients) {
      await this.notifications.send(
        userId,
        'payment.cash_decided',
        { bookingId, amount, decision, recipient },
        { dedupeKey: `${eventId}:${userId}` },
      );
    }
  }

  @OnEvent('booking.quote_proposed', { suppressErrors: false })
  async onQuoteProposed(
    { customerId, bookingId }: { customerId: string; bookingId: string },
    { eventId }: OutboxDeliveryMeta,
  ) {
    await this.notifications.send(
      customerId,
      'booking.quote_proposed',
      { bookingId },
      { dedupeKey: eventId + ':' + customerId },
    );
  }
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

  /** Payload contract: `bookingStatusChangedSchema` in `packages/shared/src/booking.ts` (HC-18). */
  @OnEvent('booking.status_changed', { suppressErrors: false })
  async onBookingStatusChanged(
    event: BookingStatusChanged,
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
        { bookingId: event.bookingId, status: event.to, audience },
        { dedupeKey: `${eventId}:${userId}` },
      );
    }
  }

  /** Payload contract: `dispatchOfferCreatedSchema` in `packages/shared/src/booking.ts`. HC-97: push with buttons. */
  @OnEvent('dispatch.offer_created', { suppressErrors: false })
  async onDispatchOfferCreated(
    { bookingId, offerId, technicianId, expiresAt }: DispatchOfferCreated,
    { eventId }: OutboxDeliveryMeta,
  ): Promise<void> {
    await this.notifications.send(
      technicianId,
      'dispatch.offer_created',
      { bookingId, offerId, expiresAt },
      { dedupeKey: `${eventId}:${technicianId}` },
    );
  }
}
