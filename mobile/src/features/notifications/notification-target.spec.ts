import { fromPushData, notificationTarget } from './notification-target';

const BOOKING = '01938a5e-7c2a-7bb1-9d41-1a2b3c4d5e6f';

describe('notificationTarget', () => {
  it('mở tin đồ cũ hết hạn từ thông báo của người bán', () => {
    const expired = { type: 'resale.listing_expired', data: { listingId: BOOKING } };
    expect(notificationTarget('CUSTOMER', expired)).toEqual({
      pathname: '/customer/resale/[id]',
      params: { id: BOOKING },
    });
    expect(notificationTarget('TECHNICIAN', expired)).toBeNull();
    expect(notificationTarget('CUSTOMER', { ...expired, data: {} })).toBeNull();
    const suspended = { ...expired, type: 'resale.listing_suspended' };
    expect(notificationTarget('CUSTOMER', suspended)).toEqual({
      pathname: '/customer/resale/[id]',
      params: { id: BOOKING },
    });
  });

  it('opens the booking screen from a proactive suggestion, for customers only (HC-48)', () => {
    const suggestion = { type: 'recommendation.suggested', data: { serviceId: BOOKING } };
    expect(notificationTarget('CUSTOMER', suggestion)).toEqual({ pathname: '/customer/booking' });
    expect(notificationTarget('TECHNICIAN', suggestion)).toBeNull();
  });

  it('opens the booking in "Lịch của tôi" for customers', () => {
    for (const type of [
      'booking.status_changed',
      'booking.visit_reminder',
      'booking.quote_proposed',
    ]) {
      expect(notificationTarget('CUSTOMER', { type, data: { bookingId: BOOKING } })).toEqual({
        pathname: '/customer/schedule',
        params: { bookingId: BOOKING },
      });
    }
  });

  it('opens a cancelled booking too for customers', () => {
    expect(
      notificationTarget('CUSTOMER', {
        type: 'booking.status_changed',
        data: { bookingId: BOOKING, status: 'CANCELLED', audience: 'CUSTOMER' },
      }),
    ).toEqual({ pathname: '/customer/schedule', params: { bookingId: BOOKING } });
  });

  it('opens the job for technicians, the job list when it was cancelled', () => {
    expect(
      notificationTarget('TECHNICIAN', {
        type: 'booking.status_changed',
        data: { bookingId: BOOKING, status: 'ASSIGNED', audience: 'TECHNICIAN' },
      }),
    ).toEqual({ pathname: '/technician/jobs/[bookingId]', params: { bookingId: BOOKING } });
    expect(
      notificationTarget('TECHNICIAN', {
        type: 'booking.status_changed',
        data: { bookingId: BOOKING, status: 'CANCELLED', audience: 'TECHNICIAN' },
      }),
    ).toEqual({ pathname: '/technician/jobs' });
  });

  it('opens the offered job for technicians only (HC-97)', () => {
    const offer = (data: Record<string, unknown>) => ({ type: 'dispatch.offer_created', data });
    const data = { bookingId: BOOKING, offerId: 'o1', expiresAt: '2026-12-19T02:01:30.000Z' };
    expect(notificationTarget('TECHNICIAN', offer(data))).toEqual({
      pathname: '/technician/jobs/[bookingId]',
      params: { bookingId: BOOKING },
    });
    expect(notificationTarget('CUSTOMER', offer(data))).toBeNull();
    expect(notificationTarget('TECHNICIAN', offer({ offerId: 'o1' }))).toBeNull();
  });

  it('opens the devices screen for maintenance reminders, customers only', () => {
    const due = {
      type: 'device.maintenance_due',
      data: { deviceId: 'd1', deviceName: 'Máy lạnh' },
    };
    expect(notificationTarget('CUSTOMER', due)).toEqual({ pathname: '/devices' });
    expect(notificationTarget('TECHNICIAN', due)).toBeNull();
  });

  it('opens the payment screen of the booking for cash collected, customers only (HC-105)', () => {
    const cash = { type: 'payment.cash_collected', data: { bookingId: BOOKING, amount: 215000 } };
    expect(notificationTarget('CUSTOMER', cash)).toEqual({
      pathname: '/customer/payment',
      params: { bookingId: BOOKING },
    });
    expect(notificationTarget('TECHNICIAN', cash)).toBeNull();
    expect(
      notificationTarget('CUSTOMER', { type: 'payment.cash_collected', data: { amount: 1 } }),
    ).toBeNull();
  });

  it('opens nothing without a usable booking id, for welcome or unknown types', () => {
    expect(notificationTarget('CUSTOMER', { type: 'booking.status_changed', data: {} })).toBeNull();
    expect(
      notificationTarget('CUSTOMER', { type: 'booking.quote_proposed', data: { bookingId: 42 } }),
    ).toBeNull();
    expect(
      notificationTarget('CUSTOMER', { type: 'account.welcome', data: { fullName: 'An' } }),
    ).toBeNull();
    expect(
      notificationTarget('CUSTOMER', { type: 'complaint.updated', data: { bookingId: BOOKING } }),
    ).toBeNull();
    expect(notificationTarget('CUSTOMER', { type: null, data: { bookingId: BOOKING } })).toBeNull();
  });
});

// M4c: thông báo trả giá mở đúng cuộc trò chuyện (spec đồ cũ §10).
describe('thông báo trả giá đồ cũ', () => {
  it.each(['resale.offer_created', 'resale.offer_answered'])('%s mở khung chat', (type) => {
    const data = { threadId: BOOKING };
    expect(notificationTarget('CUSTOMER', { type, data })).toEqual({
      pathname: '/customer/resale/chat/[id]',
      params: { id: BOOKING },
    });
    expect(notificationTarget('TECHNICIAN', { type, data })).toBeNull();
    expect(notificationTarget('CUSTOMER', { type, data: {} })).toBeNull();
  });
});

describe('thông báo cộng đồng và chợ', () => {
  const customer = (type: string, data: Record<string, unknown>) =>
    notificationTarget('CUSTOMER', { type, data });

  it('bình luận, trả lời, bài mới mở đúng bài ở nhánh của vai trò', () => {
    const data = { postId: BOOKING, name: 'Hà T.' };
    for (const type of [
      'community.commented',
      'community.replied',
      'community.moderated',
      'community.new_post',
      'community.friend_post',
    ]) {
      const params = { id: BOOKING };
      expect(customer(type, data)).toEqual({ pathname: '/customer/community/[id]', params });
      expect(notificationTarget('TECHNICIAN', { type, data })).toEqual({
        pathname: '/technician/community/[id]',
        params,
      });
      expect(customer(type, {})).toBeNull();
    }
  });

  it('theo dõi mới mở trang cá nhân, lời mời và chấp nhận mở đúng cuộc trò chuyện', () => {
    const followed = { publicId: BOOKING, name: 'Hà T.' };
    expect(customer('social.followed', followed)).toEqual({
      pathname: '/customer/community/u/[publicId]',
      params: { publicId: BOOKING },
    });
    expect(customer('social.followed', {})).toBeNull();
    for (const type of ['social.message_request', 'social.request_accepted']) {
      const data = { threadId: BOOKING, name: 'Hà T.' };
      expect(notificationTarget('TECHNICIAN', { type, data })).toEqual({
        pathname: '/technician/community/chat/[id]',
        params: { id: BOOKING },
      });
      expect(customer(type, {})).toBeNull();
    }
  });

  it.each([
    ['order.sold', '/customer/market/selling/sales'],
    ['order.return_opened', '/customer/market/selling/sales'],
    ['order.delivered', '/customer/market/orders/[id]'],
    ['order.refunded', '/customer/market/orders/[id]'],
    ['order.paid_out', '/customer/community/wallet'],
    ['order.return_charged', '/customer/community/wallet'],
    ['payment.refunded', '/customer/community/wallet'],
    ['wallet.withdrawal_paid', '/customer/community/wallet'],
    ['wallet.withdrawal_rejected', '/customer/community/wallet'],
    ['order.commission_earned', '/customer/community/affiliate'],
  ])('%s mở %s', (type, pathname) => {
    expect(customer(type, { orderId: BOOKING, sellerOrderId: BOOKING })).toMatchObject({
      pathname,
    });
  });

  it('tiền hoàn đã vào Ví thì mở Ví thay vì đơn hàng', () => {
    const data = { orderId: BOOKING, destination: 'WALLET' };
    expect(customer('order.refunded', data)).toEqual({ pathname: '/customer/community/wallet' });
  });
});

describe('fromPushData', () => {
  it('reads notificationId and type from the push data (notifications.md 4.5)', () => {
    const data = {
      bookingId: BOOKING,
      status: 'EN_ROUTE',
      audience: 'CUSTOMER',
      notificationId: 'n1',
      type: 'booking.status_changed',
    };
    expect(fromPushData(data)).toEqual({ id: 'n1', type: 'booking.status_changed', data });
  });

  it('tolerates pushes without them', () => {
    expect(fromPushData({ notificationId: 7 })).toEqual({
      id: null,
      type: null,
      data: { notificationId: 7 },
    });
  });
});
