import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  COMMUNITY_COMMENTED_EVENT,
  COMMUNITY_MODERATED_EVENT,
  ORDER_NOTIFICATION_EVENT,
  SOCIAL_FOLLOWED_EVENT,
  SOCIAL_MESSAGE_REQUEST_EVENT,
  SOCIAL_REQUEST_ACCEPTED_EVENT,
  WITHDRAWAL_DECIDED_EVENT,
  communityModeratedSchema,
  deviceMaintenanceDueSchema,
  paymentCashCollectedSchema,
  refundSucceededSchema,
  socialFollowedSchema,
  socialMessageRequestSchema,
  socialRequestAcceptedSchema,
  withdrawalDecidedSchema,
  type BookingStatusChanged,
  type DispatchOfferCreated,
  type NotificationAudience,
  type NotificationData,
  type OrderNotificationTemplate,
} from '@homecare/shared';
import { z } from 'zod';
import type { OutboxDeliveryMeta } from '../../../common/outbox/outbox.relay';
import { notifiesOnStatus } from '../domain/notification.templates';
import { NotificationsService } from '../service/notifications.service';

const shopDecision = z.object({
  applicationId: z.uuid(),
  ownerId: z.uuid(),
  shopId: z.uuid().nullable(),
  status: z.enum(['APPROVED', 'REJECTED']),
});

const orderNotification = z.object({
  userId: z.uuid(),
  template: z.enum([
    'order.sold',
    'order.delivered',
    'order.paid_out',
    'order.commission_earned',
    'order.return_opened',
    'order.return_charged',
    'order.refunded',
  ] satisfies OrderNotificationTemplate[]),
  data: z.record(z.string(), z.union([z.string(), z.number()])),
});

const communityCommented = z.object({
  postId: z.uuid(),
  name: z.string(),
  postAuthorId: z.uuid().nullable(),
  repliedUserId: z.uuid().nullable(),
});

const listingExpired = z.object({ listingId: z.uuid(), sellerId: z.uuid().optional() });

const listingSuspended = z.object({ listingId: z.uuid(), sellerId: z.uuid() });

const offerCreated = z.object({ threadId: z.uuid(), sellerId: z.uuid(), amount: z.number().int() });
const offerAnswered = z.object({ threadId: z.uuid(), buyerId: z.uuid(), accepted: z.boolean() });

interface UserRegisteredPayload {
  userId: string;
  fullName: string;
}

/**
 * [GoF: Observer] Module khác phát sự kiện, không gọi thẳng thông báo; thêm loại tin mới chỉ thêm một hàm nghe ở đây.
 * Outbox consumers (worker). Delivery is at-least-once, so every `send` carries a key made of the
 * event and the recipient. `suppressErrors: false` keeps a failed event unpublished for a retry.
 */
@Injectable()
export class NotificationsListener {
  constructor(private readonly notifications: NotificationsService) {}

  @OnEvent('shop.application_decided', { suppressErrors: false })
  async onShopDecision(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    const { ownerId, ...data } = shopDecision.parse(event);
    await this.notifications.sendShopDecision(ownerId, data, `${eventId}:${ownerId}`);
  }

  // Chợ: orders đã chọn người nhận và mẫu tin; ở đây chỉ gửi, giao lại cùng sự kiện không tạo tin thứ hai.
  @OnEvent(ORDER_NOTIFICATION_EVENT, { suppressErrors: false })
  async onOrder(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    const { userId, template, data } = orderNotification.parse(event);
    await this.notifications.send(
      userId,
      template,
      data as NotificationData[OrderNotificationTemplate],
      { dedupeKey: `${eventId}:${userId}` },
    );
  }

  // Cộng đồng: một bình luận báo cho người được trả lời và chủ bài, mỗi người một tin.
  @OnEvent(COMMUNITY_COMMENTED_EVENT, { suppressErrors: false })
  async onCommunityComment(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    const { postId, name, postAuthorId, repliedUserId } = communityCommented.parse(event);
    const data = { postId, name };
    if (repliedUserId)
      await this.notifications.send(repliedUserId, 'community.replied', data, {
        dedupeKey: `${eventId}:${repliedUserId}`,
      });
    if (postAuthorId)
      await this.notifications.send(postAuthorId, 'community.commented', data, {
        dedupeKey: `${eventId}:${postAuthorId}`,
      });
  }

  // Kiểm duyệt: tác giả biết bài hoặc bình luận được duyệt, bị ẩn hay đang bị xem lại, và vì sao.
  @OnEvent(COMMUNITY_MODERATED_EVENT, { suppressErrors: false })
  async onCommunityModerated(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    const { userId, ...data } = communityModeratedSchema.parse(event);
    await this.notifications.send(userId, 'community.moderated', data, {
      dedupeKey: `${eventId}:${userId}`,
    });
  }

  // Mỗi cặp chỉ báo theo dõi một lần: bỏ rồi theo dõi lại không nhắc người kia nữa.
  @OnEvent(SOCIAL_FOLLOWED_EVENT, { suppressErrors: false })
  async onSocialFollowed(event: unknown): Promise<void> {
    const { followerId, followedId, publicId, name } = socialFollowedSchema.parse(event);
    await this.notifications.send(
      followedId,
      'social.followed',
      { publicId, name },
      { dedupeKey: `social.followed:${followerId}:${followedId}` },
    );
  }

  @OnEvent(SOCIAL_MESSAGE_REQUEST_EVENT, { suppressErrors: false })
  async onMessageRequest(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    const { recipientId, threadId, name } = socialMessageRequestSchema.parse(event);
    await this.notifications.send(
      recipientId,
      'social.message_request',
      { threadId, name },
      { dedupeKey: `${eventId}:${recipientId}` },
    );
  }

  @OnEvent(SOCIAL_REQUEST_ACCEPTED_EVENT, { suppressErrors: false })
  async onRequestAccepted(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    const { recipientId, threadId, name } = socialRequestAcceptedSchema.parse(event);
    await this.notifications.send(
      recipientId,
      'social.request_accepted',
      { threadId, name },
      { dedupeKey: `${eventId}:${recipientId}` },
    );
  }

  // PAY-6: khách nhận kết quả khoản đã thu. Cùng eventId chỉ lưu một thông báo khi Outbox phát lại.
  @OnEvent('payment.cash_collected', { suppressErrors: false })
  async onCashCollected(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    // Sự kiện còn trong Outbox của luồng cũ chỉ báo khoản chờ, tránh gửi nhầm thông báo đã thu.
    if (typeof event === 'object' && event !== null && 'autoConfirmAt' in event) return;
    const { bookingId, customerId, amount } = paymentCashCollectedSchema.parse(event);
    await this.notifications.send(
      customerId,
      'payment.cash_collected',
      { bookingId, amount },
      { dedupeKey: `${eventId}:${customerId}` },
    );
  }

  // Luật ví: báo khách khi tiền hoàn đã vào Ví. Các đích hoàn khác giữ cách báo hiện có.
  @OnEvent('refund.succeeded', { suppressErrors: false })
  async onRefunded(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    const { bookingId, customerId, amount, destination } = refundSucceededSchema.parse(event);
    if (destination !== 'WALLET') return;
    await this.notifications.send(
      customerId,
      'payment.refunded',
      { bookingId, amount },
      { dedupeKey: `${eventId}:${customerId}` },
    );
  }

  // Ví: báo chủ ví khi admin đã chuyển khoản hoặc từ chối yêu cầu rút.
  @OnEvent(WITHDRAWAL_DECIDED_EVENT, { suppressErrors: false })
  async onWithdrawalDecided(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    const { ownerId, amount, status } = withdrawalDecidedSchema.parse(event);
    const template =
      status === 'PAID' ? 'wallet.withdrawal_paid' : ('wallet.withdrawal_rejected' as const);
    await this.notifications.send(
      ownerId,
      template,
      { amount },
      { dedupeKey: `${eventId}:${ownerId}` },
    );
  }

  // Spec resale §10: giao lại cùng event chỉ tạo một thông báo; payload cũ không có người nhận.
  @OnEvent('resale.listing_expired', { suppressErrors: false })
  async onListingExpired(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    const { listingId, sellerId } = listingExpired.parse(event);
    if (!sellerId) return;
    await this.notifications.send(
      sellerId,
      'resale.listing_expired',
      { listingId },
      { dedupeKey: `${eventId}:${sellerId}` },
    );
  }

  // §10: sự kiện giao lại chỉ tạo một thông báo, dữ liệu gửi đi chỉ dùng để mở tin.
  @OnEvent('resale.listing_suspended', { suppressErrors: false })
  async onListingSuspended(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    const { listingId, sellerId } = listingSuspended.parse(event);
    await this.notifications.send(
      sellerId,
      'resale.listing_suspended',
      { listingId },
      { dedupeKey: `${eventId}:${sellerId}` },
    );
  }

  // §10: chỉ chuyển trường cần hiển thị và điều hướng, chống trùng khi worker giao lại.
  @OnEvent('resale.offer_created', { suppressErrors: false })
  async onResaleOfferCreated(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    const { threadId, sellerId, amount } = offerCreated.parse(event);
    await this.notifications.send(
      sellerId,
      'resale.offer_created',
      { threadId, amount },
      {
        dedupeKey: `${eventId}:${sellerId}`,
      },
    );
  }

  @OnEvent('resale.offer_answered', { suppressErrors: false })
  async onResaleOfferAnswered(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    const { threadId, buyerId, accepted } = offerAnswered.parse(event);
    await this.notifications.send(
      buyerId,
      'resale.offer_answered',
      { threadId, accepted },
      {
        dedupeKey: `${eventId}:${buyerId}`,
      },
    );
  }

  // HC-70: nhắc bảo trì tự động sinh từ worker; gửi đúng mẫu device.maintenance_due và tôn trọng tùy chọn nhận.
  @OnEvent('device.maintenance_due', { suppressErrors: false })
  async onDeviceMaintenanceDue(event: unknown, { eventId }: OutboxDeliveryMeta): Promise<void> {
    const { userId, deviceId, deviceName } = deviceMaintenanceDueSchema.parse(event);
    await this.notifications.send(
      userId,
      'device.maintenance_due',
      { deviceId, deviceName },
      { dedupeKey: `${eventId}:${userId}` },
    );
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
