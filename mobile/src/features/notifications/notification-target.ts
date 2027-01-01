import { NotificationTemplate } from '@homecare/shared';

/**
 * Màn mở ra khi bấm một thông báo, trong danh sách Chuông hay trên push (HC-93). Logic thuần để
 * test bằng jest; điều hướng thật ở `open-notification.ts`.
 */
export type NotificationTarget =
  | { pathname: '/customer/resale/chat/[id]'; params: { id: string } }
  | { pathname: '/customer/resale/[id]'; params: { id: string } }
  | { pathname: '/customer/schedule'; params: { bookingId: string } }
  | { pathname: '/customer/booking' }
  | { pathname: '/customer/community/[id]' | '/technician/community/[id]'; params: { id: string } }
  | {
      pathname: '/customer/community/u/[publicId]' | '/technician/community/u/[publicId]';
      params: { publicId: string };
    }
  | {
      pathname: '/customer/community/chat/[id]' | '/technician/community/chat/[id]';
      params: { id: string };
    }
  | { pathname: '/customer/market/orders/[id]'; params: { id: string } }
  | { pathname: '/customer/market/selling/sales' }
  | { pathname: '/customer/community/wallet' | '/technician/community/wallet' }
  | { pathname: '/customer/community/affiliate' }
  | { pathname: '/customer/payment'; params: { bookingId: string } }
  | { pathname: '/technician/jobs/[bookingId]'; params: { bookingId: string } }
  | { pathname: '/technician/jobs' }
  | { pathname: '/devices' };

export type NotificationRole = 'CUSTOMER' | 'TECHNICIAN';

/**
 * Nội dung bấm được của một thông báo. Thông báo trong danh sách có `type` riêng và `data`; push
 * gộp cả hai vào `data` (`type`, `notificationId`, notifications.md mục 4.5).
 */
export interface OpenableNotification {
  id: string | null;
  type: string | null;
  data: Record<string, unknown>;
}

export function fromPushData(data: Record<string, unknown>): OpenableNotification {
  return {
    id: typeof data.notificationId === 'string' ? data.notificationId : null,
    type: typeof data.type === 'string' ? data.type : null,
    data,
  };
}

/**
 * Khách: lịch hẹn mở chi tiết ở "Lịch của tôi", bảo trì mở "Thiết bị". Thợ: đơn mở chi tiết công
 * việc, đơn đã hủy mở danh sách công việc. Chào mừng và loại app chưa biết: không mở màn nào.
 */
export function notificationTarget(
  role: NotificationRole,
  notification: Pick<OpenableNotification, 'type' | 'data'>,
): NotificationTarget | null {
  const { type, data } = notification;
  const bookingId = typeof data.bookingId === 'string' && data.bookingId ? data.bookingId : null;

  switch (type) {
    case NotificationTemplate.BOOKING_STATUS_CHANGED:
    case NotificationTemplate.BOOKING_VISIT_REMINDER:
    case NotificationTemplate.BOOKING_QUOTE_PROPOSED:
      if (!bookingId) return null;
      if (role === 'CUSTOMER') return { pathname: '/customer/schedule', params: { bookingId } };
      if (data.status === 'CANCELLED') return { pathname: '/technician/jobs' };
      return { pathname: '/technician/jobs/[bookingId]', params: { bookingId } };
    // Spec resale §10: người bán mở lại trang quản lý tin từ thông báo hết hạn hoặc bị treo.
    case NotificationTemplate.RESALE_LISTING_EXPIRED:
    case NotificationTemplate.RESALE_LISTING_SUSPENDED: {
      const { listingId } = data;
      return role === 'CUSTOMER' && typeof listingId === 'string' && listingId
        ? { pathname: '/customer/resale/[id]', params: { id: listingId } }
        : null;
    }
    // §10: đề nghị và kết quả mở đúng cuộc trò chuyện đã ghi trong thông báo.
    case NotificationTemplate.RESALE_OFFER_CREATED:
    case NotificationTemplate.RESALE_OFFER_ANSWERED: {
      const { threadId } = data;
      return role === 'CUSTOMER' && typeof threadId === 'string' && threadId
        ? { pathname: '/customer/resale/chat/[id]', params: { id: threadId } }
        : null;
    }
    // Bình luận, trả lời, kết quả kiểm duyệt hoặc bài mới: mở đúng bài viết, ở nhánh của vai trò đang dùng.
    case NotificationTemplate.COMMUNITY_MODERATED:
    case NotificationTemplate.COMMUNITY_COMMENTED:
    case NotificationTemplate.COMMUNITY_REPLIED:
    case NotificationTemplate.COMMUNITY_NEW_POST:
    case NotificationTemplate.COMMUNITY_FRIEND_POST: {
      const { postId } = data;
      if (typeof postId !== 'string' || !postId) return null;
      return {
        pathname: role === 'CUSTOMER' ? '/customer/community/[id]' : '/technician/community/[id]',
        params: { id: postId },
      };
    }
    // Người theo dõi mới: mở trang cá nhân của họ ở nhánh của vai trò đang dùng.
    case NotificationTemplate.SOCIAL_FOLLOWED: {
      const { publicId } = data;
      if (typeof publicId !== 'string' || !publicId) return null;
      return {
        pathname:
          role === 'CUSTOMER'
            ? '/customer/community/u/[publicId]'
            : '/technician/community/u/[publicId]',
        params: { publicId },
      };
    }
    case NotificationTemplate.SOCIAL_MESSAGE_REQUEST:
    case NotificationTemplate.SOCIAL_REQUEST_ACCEPTED: {
      const { threadId } = data;
      if (typeof threadId !== 'string' || !threadId) return null;
      return {
        pathname:
          role === 'CUSTOMER' ? '/customer/community/chat/[id]' : '/technician/community/chat/[id]',
        params: { id: threadId },
      };
    }
    // Chợ (spec market mục 6): người bán tới đơn bán, người mua tới đơn mua, tiền về thì mở ví.
    case NotificationTemplate.ORDER_SOLD:
    case NotificationTemplate.ORDER_RETURN_OPENED:
      return role === 'CUSTOMER' ? { pathname: '/customer/market/selling/sales' } : null;
    case NotificationTemplate.ORDER_DELIVERED:
    case NotificationTemplate.ORDER_REFUNDED: {
      const { orderId, destination } = data;
      if (role === 'CUSTOMER' && destination === 'WALLET')
        return { pathname: '/customer/community/wallet' };
      return role === 'CUSTOMER' && typeof orderId === 'string' && orderId
        ? { pathname: '/customer/market/orders/[id]', params: { id: orderId } }
        : null;
    }
    // Kỹ thuật viên cũng rút được hoa hồng nên có màn Ví ở nhánh của mình.
    case NotificationTemplate.WALLET_WITHDRAWAL_PAID:
    case NotificationTemplate.WALLET_WITHDRAWAL_REJECTED:
      return {
        pathname:
          role === 'CUSTOMER' ? '/customer/community/wallet' : '/technician/community/wallet',
      };
    case NotificationTemplate.PAYMENT_REFUNDED:
    case NotificationTemplate.ORDER_PAID_OUT:
    case NotificationTemplate.ORDER_RETURN_CHARGED:
      return role === 'CUSTOMER' ? { pathname: '/customer/community/wallet' } : null;
    case NotificationTemplate.ORDER_COMMISSION_EARNED:
      return role === 'CUSTOMER' ? { pathname: '/customer/community/affiliate' } : null;
    case NotificationTemplate.DEVICE_MAINTENANCE_DUE:
      return role === 'CUSTOMER' ? { pathname: '/devices' } : null;
    // HC-48: mở màn đặt lịch, giống nút của thẻ gợi ý ở trang chủ.
    case NotificationTemplate.RECOMMENDATION_SUGGESTED:
      return role === 'CUSTOMER' ? { pathname: '/customer/booking' } : null;
    case NotificationTemplate.PAYMENT_CASH_COLLECTED:
      // HC-105: khách mở thẳng màn thanh toán để xem khoản tiền mặt đã ghi nhận.
      return role === 'CUSTOMER' && bookingId
        ? { pathname: '/customer/payment', params: { bookingId } }
        : null;
    case NotificationTemplate.DISPATCH_OFFER_CREATED:
      return role === 'TECHNICIAN' && bookingId
        ? { pathname: '/technician/jobs/[bookingId]', params: { bookingId } }
        : null;
    default:
      return null;
  }
}
