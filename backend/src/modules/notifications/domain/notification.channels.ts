import {
  JOB_OFFER_CATEGORY_ID,
  JOB_OFFER_CHANNEL_ID,
  NotificationTemplate,
  type NotificationData,
  type NotificationPreferences,
} from '@homecare/shared';

/** Same values as the Prisma enum `NotificationChannel` */
export type DeliveryChannel = 'REALTIME' | 'PUSH' | 'EMAIL';

interface ChannelRule {
  /** Sent besides REALTIME, which every notification gets (it feeds the in-app list) */
  outbound: DeliveryChannel[];
  /** The profile switch that turns `outbound` off for this kind; none = always sent */
  preference?: keyof NotificationPreferences;
}

/** Spec section 4.2 */
const RULES: Record<NotificationTemplate, ChannelRule> = {
  'account.welcome': { outbound: ['EMAIL'] },
  'booking.status_changed': { outbound: ['PUSH'] },
  'booking.visit_reminder': { outbound: ['PUSH'], preference: 'visitReminder' },
  'booking.quote_proposed': { outbound: ['PUSH'], preference: 'quote' },
  // PAY-6: luôn gửi push để khách biết tiền mặt đã được ghi nhận.
  'payment.cash_collected': { outbound: ['PUSH'] },
  'payment.refunded': { outbound: ['PUSH'] },
  'wallet.withdrawal_paid': { outbound: ['PUSH'] },
  'wallet.withdrawal_rejected': { outbound: ['PUSH'] },
  // Spec resale §10: báo cho người bán cả trong app và qua push.
  'resale.listing_expired': { outbound: ['PUSH'] },
  'resale.listing_suspended': { outbound: ['PUSH'] },
  // Chợ: đơn mới, hàng tới, tiền về và trả hàng đều cần người nhận phản ứng nên có push.
  'order.sold': { outbound: ['PUSH'] },
  'order.delivered': { outbound: ['PUSH'] },
  'order.paid_out': { outbound: ['PUSH'] },
  'order.commission_earned': { outbound: ['PUSH'] },
  'order.return_opened': { outbound: ['PUSH'] },
  'order.return_charged': { outbound: ['PUSH'] },
  'order.refunded': { outbound: ['PUSH'] },
  // Bình luận mới có thể tới dồn dập nên chỉ hiện trong app; được trả lời thì đẩy ra ngoài.
  'community.commented': { outbound: [] },
  'community.replied': { outbound: ['PUSH'] },
  'community.moderated': { outbound: ['PUSH'] },
  // Bài mới: chỉ bạn bè (theo dõi nhau) bị đẩy ra ngoài app, người theo dõi một chiều không bị làm phiền.
  'community.new_post': { outbound: [] },
  'community.friend_post': { outbound: ['PUSH'] },
  // Theo dõi mới chỉ hiện trong app; lời mời và chấp nhận cần người nhận vào trả lời.
  'social.followed': { outbound: [] },
  'social.message_request': { outbound: ['PUSH'] },
  'social.request_accepted': { outbound: ['PUSH'] },
  'resale.offer_created': { outbound: ['PUSH'] },
  'resale.offer_answered': { outbound: ['PUSH'] },
  'device.maintenance_due': { outbound: ['PUSH'], preference: 'maintenanceDue' },
  'dispatch.offer_created': { outbound: ['PUSH'] },
  // HC-48: gợi ý chủ động dùng chung công tắc cảnh báo bảo trì; tắt thì chỉ còn trong danh sách in-app.
  'recommendation.suggested': { outbound: ['PUSH'], preference: 'maintenanceDue' },
};

/** The switch to read before sending this template, if any */
export const preferenceFor = (
  template: NotificationTemplate,
): keyof NotificationPreferences | undefined => RULES[template].preference;

/**
 * Channels to create deliveries for. A switched-off kind still reaches the in-app list (REALTIME)
 * but sends no push or email. `preferences` null = the user never changed them = all on.
 */
export function channelsFor(
  template: NotificationTemplate,
  preferences: NotificationPreferences | null,
): DeliveryChannel[] {
  const { outbound, preference } = RULES[template];
  const switchedOff = preference !== undefined && preferences?.[preference] === false;
  return switchedOff ? ['REALTIME'] : ['REALTIME', ...outbound];
}

/** Expo push fields besides title, body and data (spec section 4.5) */
export interface PushOptions {
  categoryId?: string;
  channelId?: string;
  /** Unix seconds; Expo/FCM/APNs drop the push if it is still undelivered then */
  expiration?: number;
}

/**
 * Per-template push fields. `null`: the push is out of date and must not be sent (an offer past
 * its deadline: the dispatcher retries a push for up to ~7 min, longer than some offers live).
 */
export function pushOptionsFor(type: string, data: unknown, now: number): PushOptions | null {
  if (type !== NotificationTemplate.DISPATCH_OFFER_CREATED) return {};
  const expiresAt = Date.parse((data as NotificationData['dispatch.offer_created']).expiresAt);
  if (expiresAt <= now) return null;
  return {
    categoryId: JOB_OFFER_CATEGORY_ID,
    channelId: JOB_OFFER_CHANNEL_ID,
    expiration: Math.floor(expiresAt / 1000),
  };
}
