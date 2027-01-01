import type {
  BookingStatus,
  NotificationAudience,
  NotificationData,
  NotificationTemplate,
} from '@homecare/shared';

export interface NotificationContent {
  title: string;
  body: string;
}

/**
 * Which booking statuses each side is told about, and with what words. The event carries no
 * booking code, so the text names no booking: the client opens it from `data.bookingId`.
 */
const BOOKING_STATUS_MESSAGES: Record<
  NotificationAudience,
  Partial<Record<BookingStatus, NotificationContent>>
> = {
  CUSTOMER: {
    ASSIGNED: {
      title: 'Đã có kỹ thuật viên',
      body: 'Đơn của bạn đã được gán kỹ thuật viên.',
    },
    EN_ROUTE: {
      title: 'Kỹ thuật viên đang đến',
      body: 'Kỹ thuật viên đang trên đường đến chỗ bạn.',
    },
    ARRIVED: {
      title: 'Kỹ thuật viên đã đến',
      body: 'Kỹ thuật viên đã đến nơi.',
    },
    WORK_DONE: {
      title: 'Công việc đã làm xong',
      body: 'Kỹ thuật viên đã làm xong đơn của bạn.',
    },
    CANCELLED: { title: 'Đơn đã hủy', body: 'Đơn của bạn đã bị hủy.' },
  },
  TECHNICIAN: {
    ASSIGNED: { title: 'Bạn có đơn mới', body: 'Bạn được giao một đơn mới.' },
    CANCELLED: { title: 'Đơn đã hủy', body: 'Một đơn bạn được giao đã bị hủy.' },
  },
};

export const notifiesOnStatus = (audience: NotificationAudience, status: BookingStatus): boolean =>
  status in BOOKING_STATUS_MESSAGES[audience];

const formatTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

/** Người theo dõi và bạn bè đọc cùng một nội dung, chỉ khác kênh gửi (notification.channels). */
const newPost = ({ name, excerpt, isVideo }: NotificationData['community.new_post']) => ({
  title: `${name} vừa đăng ${isVideo ? 'video' : 'bài'} mới`,
  body: excerpt,
});

const TEMPLATES: {
  [T in NotificationTemplate]: (data: NotificationData[T]) => NotificationContent;
} = {
  'account.welcome': ({ fullName }) => ({
    title: 'Chào mừng đến với HomeCare',
    body: `Xin chào ${fullName}, tài khoản của bạn đã sẵn sàng.`,
  }),
  'booking.status_changed': ({ audience, status }) =>
    BOOKING_STATUS_MESSAGES[audience][status] ?? {
      title: 'Cập nhật đơn',
      body: 'Đơn của bạn đã đổi trạng thái.',
    },
  'booking.visit_reminder': ({ scheduledAt }) => ({
    title: 'Sắp đến lịch hẹn',
    body: `Kỹ thuật viên sẽ đến lúc ${formatTime.format(new Date(scheduledAt))}.`,
  }),
  'booking.quote_proposed': () => ({
    title: 'Có báo giá mới',
    body: 'Đơn của bạn đã có báo giá sau khi kiểm tra, vui lòng xem và xác nhận.',
  }),
  // PAY-6: hiện số tiền đã ghi nhận để khách biết kết quả và cách liên hệ hỗ trợ.
  'payment.cash_collected': ({ amount }) => ({
    title: 'Đã ghi nhận tiền mặt',
    body: `Kỹ thuật viên đã ghi nhận thu ${amount.toLocaleString('vi-VN')} đ tiền mặt. Nếu chưa đúng, hãy nhắn HomeCare trong mục Chat hỗ trợ.`,
  }),
  'payment.refunded': ({ amount }) => ({
    title: 'Tiền hoàn đã vào Ví',
    body: `Bạn nhận ${amount.toLocaleString('vi-VN')} đ tiền hoàn của lịch dịch vụ. Mở Ví để xem.`,
  }),
  'wallet.withdrawal_paid': ({ amount }) => ({
    title: 'Đã chuyển tiền rút',
    body: `${amount.toLocaleString('vi-VN')} đ đã được chuyển về tài khoản ngân hàng của bạn.`,
  }),
  'wallet.withdrawal_rejected': ({ amount }) => ({
    title: 'Yêu cầu rút tiền bị từ chối',
    body: `${amount.toLocaleString('vi-VN')} đ đã trở lại Ví. Mở Ví để xem lý do.`,
  }),
  // Spec resale §10: giải thích vì sao tin bị ẩn và cách đăng lại.
  'resale.listing_expired': () => ({
    title: 'Phiếu kiểm định đã hết hạn',
    body: 'Tin đồ cũ đã được ẩn. Hãy đặt kiểm định lại nếu bạn muốn đăng tin.',
  }),
  // Spec resale §10: báo người bán mà không đưa danh tính hay nội dung của người báo.
  'resale.listing_suspended': () => ({
    title: 'Tin đồ cũ đã bị tạm treo',
    body: 'HomeCare đang xem xét tin của bạn. Bạn có thể liên hệ hỗ trợ để biết thêm.',
  }),
  // Spec resale §10: chỉ nêu số tiền và kết quả, không nhắc câu kèm theo hay tên người kia.
  'resale.offer_created': ({ amount }) => ({
    title: 'Có người trả giá',
    body: `Bạn nhận được đề nghị ${amount.toLocaleString('vi-VN')} đ cho máy đang bán.`,
  }),
  'resale.offer_answered': ({ accepted }) =>
    accepted
      ? {
          title: 'Người bán đồng ý giá của bạn',
          body: 'Hãy hẹn gặp để xem máy. Đồng ý giá không giữ máy cho ai.',
        }
      : { title: 'Người bán từ chối giá', body: 'Bạn có thể nhắn thêm hoặc trả giá khác.' },
  // Chợ, market.md mục 6: nói rõ tiền đang ở đâu và người nhận tin cần làm gì tiếp.
  'order.sold': ({ title }) => ({
    title: 'Bạn có đơn mới',
    body: `${title} đã được thanh toán. Đóng gói rồi bấm bàn giao cho hãng giao.`,
  }),
  'order.delivered': ({ title }) => ({
    title: 'Hàng đã tới',
    body: `Kiểm tra ${title} rồi xác nhận. HomeCare vẫn đang giữ tiền giúp bạn.`,
  }),
  'order.paid_out': ({ amount }) => ({
    title: 'Tiền bán đã về ví',
    body: `Bạn nhận ${amount.toLocaleString('vi-VN')} đ. Người mua đã nhận đúng hàng.`,
  }),
  'order.commission_earned': ({ amount, title }) => ({
    title: `Bạn nhận ${amount.toLocaleString('vi-VN')} đ hoa hồng`,
    body: `Có người mua ${title} qua bài hoặc Trưng bày của bạn.`,
  }),
  'order.return_opened': ({ title }) => ({
    title: 'Có yêu cầu trả hàng',
    body: `Người mua muốn trả ${title}. Trả lời trong 48 giờ để không bị chuyển cho admin.`,
  }),
  'order.return_charged': ({ title, amount }) => ({
    title: 'Đã trừ phí trả hàng',
    body: `Bạn chịu ${amount.toLocaleString('vi-VN')} đ phí giao hai chiều vì ${title} bị trả do lỗi người bán. Mở Ví để xem.`,
  }),
  'order.refunded': ({ amount, destination }) =>
    destination === 'WALLET'
      ? {
          title: 'Tiền hoàn đã vào Ví',
          body: `Bạn nhận ${amount.toLocaleString('vi-VN')} đ tiền hoàn của đơn hàng. Mở Ví để xem.`,
        }
      : {
          title: 'Đã hoàn tiền',
          body: `${amount.toLocaleString('vi-VN')} đ đã được hoàn qua cổng thanh toán.`,
        },
  // Cộng đồng: chỉ nêu tên người viết, nội dung đọc trong bài (đã che số điện thoại).
  'community.commented': ({ name }) => ({
    title: `${name} đã bình luận bài của bạn`,
    body: 'Mở bài viết để đọc và trả lời.',
  }),
  'community.moderated': ({ target, outcome, reason }) => {
    const what = target === 'POST' ? 'Bài viết' : 'Bình luận';
    if (outcome === 'APPROVED')
      return { title: `${what} đã được duyệt`, body: `${what} của bạn đang hiện với mọi người.` };
    return outcome === 'HELD'
      ? { title: `${what} đang được xem lại`, body: `Tạm thời chỉ mình bạn thấy. Lý do: ${reason}` }
      : { title: `${what} đã bị ẩn`, body: `Lý do: ${reason}` };
  },
  'community.new_post': newPost,
  'community.friend_post': newPost,
  'community.replied': ({ name }) => ({
    title: `${name} đã trả lời bình luận của bạn`,
    body: 'Mở bài viết để đọc tiếp cuộc trò chuyện.',
  }),
  'social.followed': ({ name }) => ({
    title: `${name} đã theo dõi bạn`,
    body: 'Mở trang cá nhân để xem và theo dõi lại.',
  }),
  'social.message_request': ({ name }) => ({
    title: `${name} muốn nhắn tin với bạn`,
    body: 'Mở lời mời để đọc rồi chấp nhận hoặc từ chối.',
  }),
  'social.request_accepted': ({ name }) => ({
    title: `${name} đã chấp nhận lời mời`,
    body: 'Hai bạn nhắn tin cho nhau được rồi.',
  }),
  'device.maintenance_due': ({ deviceName }) => ({
    title: 'Đến hạn bảo trì',
    body: `${deviceName} đã đến hạn bảo trì.`,
  }),
  // HC-48: nội dung đã dựng từ dữ liệu thật lúc gửi (nhiệt độ, số ngày quá hạn, số KTV).
  'recommendation.suggested': ({ message }) => ({
    title: 'Gợi ý chăm sóc nhà',
    body: message,
  }),
  'dispatch.offer_created': ({ expiresAt }) => ({
    title: 'Có việc mới',
    body: `Bạn có lời mời nhận việc mới. Nhận hoặc từ chối trước ${formatTime.format(new Date(expiresAt))}.`,
  }),
};

export function render<T extends NotificationTemplate>(
  template: T,
  data: NotificationData[T],
): NotificationContent {
  return TEMPLATES[template](data);
}
