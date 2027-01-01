import { z } from 'zod';
import type { BookingStatus } from './enums';

/**
 * Notifications contract (owner: package 3). Server: backend/src/modules/notifications.
 * Spec: docs/specs/notifications.md. Every endpoint only touches the caller's own data.
 * New notifications are also pushed over Socket.IO as `notification.created` (`NotificationView`).
 */
export const NotificationTemplate = {
  ACCOUNT_WELCOME: 'account.welcome',
  BOOKING_STATUS_CHANGED: 'booking.status_changed',
  BOOKING_VISIT_REMINDER: 'booking.visit_reminder',
  BOOKING_QUOTE_PROPOSED: 'booking.quote_proposed',
  PAYMENT_CASH_COLLECTED: 'payment.cash_collected',
  /** Tiền hoàn của lịch dịch vụ đã vào Ví (docs/specs/wallet.md). */
  PAYMENT_REFUNDED: 'payment.refunded',
  /** Admin đã chuyển khoản, hoặc từ chối và tiền trở lại Ví. */
  WALLET_WITHDRAWAL_PAID: 'wallet.withdrawal_paid',
  WALLET_WITHDRAWAL_REJECTED: 'wallet.withdrawal_rejected',
  DEVICE_MAINTENANCE_DUE: 'device.maintenance_due',
  DISPATCH_OFFER_CREATED: 'dispatch.offer_created',
  RESALE_LISTING_EXPIRED: 'resale.listing_expired',
  RESALE_OFFER_CREATED: 'resale.offer_created',
  RESALE_OFFER_ANSWERED: 'resale.offer_answered',
  RESALE_LISTING_SUSPENDED: 'resale.listing_suspended',
  /** Chợ (docs/specs/market.md mục 6): mỗi bên chỉ nhận tin của việc mình cần biết. */
  ORDER_SOLD: 'order.sold',
  ORDER_DELIVERED: 'order.delivered',
  ORDER_PAID_OUT: 'order.paid_out',
  ORDER_COMMISSION_EARNED: 'order.commission_earned',
  ORDER_RETURN_OPENED: 'order.return_opened',
  /** Người bán bị trừ phí giao hai chiều khi nhận lại hàng trả do lỗi của họ. */
  ORDER_RETURN_CHARGED: 'order.return_charged',
  ORDER_REFUNDED: 'order.refunded',
  /** Cộng đồng: có người bình luận bài của mình, hoặc trả lời bình luận của mình. */
  COMMUNITY_COMMENTED: 'community.commented',
  COMMUNITY_REPLIED: 'community.replied',
  /** Kiểm duyệt: báo tác giả khi nội dung được duyệt, bị ẩn hoặc bị giữ lại để xem. */
  COMMUNITY_MODERATED: 'community.moderated',
  /** Bài mới của người mình theo dõi: chỉ trong app. Bạn bè (theo dõi nhau) dùng mẫu có push. */
  COMMUNITY_NEW_POST: 'community.new_post',
  COMMUNITY_FRIEND_POST: 'community.friend_post',
  /** Mạng xã hội: có người theo dõi mới, có lời mời nhắn tin, lời mời được chấp nhận. */
  SOCIAL_FOLLOWED: 'social.followed',
  SOCIAL_MESSAGE_REQUEST: 'social.message_request',
  SOCIAL_REQUEST_ACCEPTED: 'social.request_accepted',
  /** HC-48: gợi ý chủ động (push + in-app), nội dung dựng từ dữ liệu thật lúc gửi. */
  RECOMMENDATION_SUGGESTED: 'recommendation.suggested',
} as const;
export type NotificationTemplate = (typeof NotificationTemplate)[keyof typeof NotificationTemplate];

export type NotificationAudience = 'CUSTOMER' | 'TECHNICIAN';

/**
 * What each template needs. The same object reaches clients as `data`, to navigate on tap.
 * Booking templates carry only `bookingId`: `booking.status_changed` has no booking code and
 * `notifications` may not read the booking tables, so the text names no booking.
 */
export type NotificationData = {
  'account.welcome': { fullName: string };
  'booking.status_changed': {
    bookingId: string;
    status: BookingStatus;
    audience: NotificationAudience;
  };
  'booking.visit_reminder': { bookingId: string; scheduledAt: string };
  'booking.quote_proposed': { bookingId: string };
  /** HC-105: KTV báo đã thu tiền mặt, khách cần vào xác nhận đã trả hay chưa */
  'payment.cash_collected': { bookingId: string; amount: number };
  'payment.refunded': { bookingId: string; amount: number };
  'wallet.withdrawal_paid': { amount: number };
  'wallet.withdrawal_rejected': { amount: number };
  'device.maintenance_due': { deviceId: string; deviceName: string };
  /** HC-97: an offer for the technician; the push has Nhận / Từ chối buttons */
  'dispatch.offer_created': { bookingId: string; offerId: string; expiresAt: string };
  /** Sàn đồ cũ mục 10: phiếu kiểm định hết hạn nên tin đã ẩn, báo người bán */
  'resale.listing_expired': { listingId: string };
  /** Mục 10: người bán có đề nghị giá mới; người mua được trả lời. Bấm vào mở cuộc trò chuyện */
  'resale.offer_created': { threadId: string; amount: number };
  'resale.offer_answered': { threadId: string; accepted: boolean };
  /** Mục 10: admin treo tin. Không nêu ai báo cáo */
  'resale.listing_suspended': { listingId: string };
  /** Người bán: có đơn đã trả tiền. `sellerOrderId` mở đơn bán, `orderId` mở đơn mua. */
  'order.sold': { sellerOrderId: string; title: string };
  'order.delivered': { orderId: string; title: string };
  'order.paid_out': { sellerOrderId: string; amount: number };
  /** Người giới thiệu chỉ biết số tiền và tên món, không biết ai mua. */
  'order.commission_earned': { amount: number; title: string };
  'order.return_opened': { sellerOrderId: string; title: string };
  'order.return_charged': { sellerOrderId: string; title: string; amount: number };
  /** Thông báo cũ không có `destination` là khoản hoàn qua cổng. */
  'order.refunded': { orderId: string; amount: number; destination?: 'WALLET' | 'GATEWAY' };
  'community.commented': { postId: string; name: string };
  'community.replied': { postId: string; name: string };
  'community.moderated': Omit<CommunityModeratedEvent, 'userId'>;
  'community.new_post': CommunityNewPostData;
  'community.friend_post': CommunityNewPostData;
  'social.followed': { publicId: string; name: string };
  'social.message_request': { threadId: string; name: string };
  'social.request_accepted': { threadId: string; name: string };
  /** HC-48: gợi ý dịch vụ kèm lý do; `message` chứa số liệu thật tại thời điểm gửi. */
  'recommendation.suggested': {
    serviceId: string;
    serviceCode: string;
    serviceTitle: string;
    message: string;
    deviceId: string | null;
  };
};

/** Một bình luận báo cho tối đa hai người: người được trả lời và chủ bài. */
export const COMMUNITY_COMMENTED_EVENT = 'community.commented';
export type CommunityCommentedEvent = {
  postId: string;
  name: string;
  postAuthorId: string | null;
  repliedUserId: string | null;
};

/** Kết quả kiểm duyệt gửi cho tác giả; không bao giờ nêu ai đã báo cáo. */
export const COMMUNITY_MODERATED_EVENT = 'community.moderated';
export const communityModeratedSchema = z
  .object({
    userId: z.uuid(),
    postId: z.uuid(),
    target: z.enum(['POST', 'COMMENT']),
    // HELD: đủ báo cáo nên tạm ẩn; APPROVED: đã duyệt hoặc hiện lại; REMOVED: admin ẩn.
    outcome: z.enum(['HELD', 'APPROVED', 'REMOVED']),
    reason: z.string(),
  })
  .strict();
export type CommunityModeratedEvent = z.infer<typeof communityModeratedSchema>;

/** Nội dung tin bài mới; `excerpt` đã che số điện thoại. */
export type CommunityNewPostData = {
  postId: string;
  name: string;
  excerpt: string;
  isVideo: boolean;
};

/** Bài lần đầu hiện với mọi người; phát đúng một lần cho mỗi bài. */
export const COMMUNITY_POST_PUBLISHED_EVENT = 'community.post_published';
export const communityPostPublishedSchema = z
  .object({ postId: z.uuid(), authorId: z.uuid() })
  .strict();
export type CommunityPostPublishedEvent = z.infer<typeof communityPostPublishedSchema>;
/** Sự kiện outbox của mạng xã hội; userId chỉ để chọn người nhận, không vào dữ liệu thông báo. */
export const SOCIAL_FOLLOWED_EVENT = 'social.followed';
export const socialFollowedSchema = z
  .object({ followerId: z.uuid(), followedId: z.uuid(), publicId: z.uuid(), name: z.string() })
  .strict();
export type SocialFollowedEvent = z.infer<typeof socialFollowedSchema>;

const socialThreadEventSchema = z
  .object({ recipientId: z.uuid(), threadId: z.uuid(), name: z.string() })
  .strict();
export const SOCIAL_MESSAGE_REQUEST_EVENT = 'social.message_request';
export const socialMessageRequestSchema = socialThreadEventSchema;
export const SOCIAL_REQUEST_ACCEPTED_EVENT = 'social.request_accepted';
export const socialRequestAcceptedSchema = socialThreadEventSchema;
export type SocialThreadEvent = z.infer<typeof socialThreadEventSchema>;

/** Thông báo của đơn hàng đi qua một sự kiện outbox duy nhất, mỗi sự kiện một người nhận. */
export const ORDER_NOTIFICATION_EVENT = 'order.notification';
export type OrderNotificationTemplate = Extract<NotificationTemplate, `order.${string}`>;

/**
 * Job offer push (HC-97, docs/specs/technician-offer-push.md). The app registers the channel and the
 * category with these ids; the server puts them on the push. No `-` or `:` in a category id (expo-notifications).
 */
export const JOB_OFFER_CHANNEL_ID = 'job-offers';
export const JOB_OFFER_CATEGORY_ID = 'job_offer';
export const JobOfferAction = { ACCEPT: 'accept', DECLINE: 'decline' } as const;
export type JobOfferAction = (typeof JobOfferAction)[keyof typeof JobOfferAction];

export interface NotificationView {
  id: string;
  type: NotificationTemplate;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPage {
  items: NotificationView[];
  page: number;
  pageSize: number;
  total: number;
}

export interface UnreadCount {
  count: number;
}

export const listNotificationsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

/** The three switches in the profile screen. Switching one off never hides the in-app entry. */
export const notificationPreferencesSchema = z
  .object({
    /** "Nhắc lịch trước khi kỹ thuật viên đến" */
    visitReminder: z.boolean(),
    /** "Báo giá sau khi kiểm tra" */
    quote: z.boolean(),
    /** "Cảnh báo đến hạn bảo trì vật dụng" */
    maintenanceDue: z.boolean(),
  })
  .strict();
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;

/** Expo push token of the device holding the current login session */
export const pushTokenSchema = z.object({ token: z.string().trim().min(1).max(255) }).strict();
export type PushTokenInput = z.infer<typeof pushTokenSchema>;
