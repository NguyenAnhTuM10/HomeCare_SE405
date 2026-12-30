// Unit quy tắc kênh, gồm push xác nhận tiền mặt HC-105.
import { channelsFor, preferenceFor, pushOptionsFor } from './notification.channels';

describe('notification channels', () => {
  const allOn = { visitReminder: true, quote: true, maintenanceDue: true };

  it('sends the welcome by email and booking updates by push, always in-app too', () => {
    expect(channelsFor('account.welcome', null)).toEqual(['REALTIME', 'EMAIL']);
    expect(channelsFor('booking.status_changed', null)).toEqual(['REALTIME', 'PUSH']);
    expect(channelsFor('booking.quote_proposed', allOn)).toEqual(['REALTIME', 'PUSH']);
    // PAY-6: tắt mọi công tắc vẫn nhận push ghi nhận tiền mặt.
    expect(
      channelsFor('payment.cash_collected', {
        visitReminder: false,
        quote: false,
        maintenanceDue: false,
      }),
    ).toEqual(['REALTIME', 'PUSH']);
  });

  it('keeps only the in-app entry when the kind is switched off', () => {
    expect(channelsFor('booking.visit_reminder', { ...allOn, visitReminder: false })).toEqual([
      'REALTIME',
    ]);
    expect(channelsFor('booking.quote_proposed', { ...allOn, quote: false })).toEqual(['REALTIME']);
    expect(channelsFor('device.maintenance_due', { ...allOn, maintenanceDue: false })).toEqual([
      'REALTIME',
    ]);
    // HC-48: gợi ý chủ động dùng chung công tắc cảnh báo bảo trì.
    expect(channelsFor('recommendation.suggested', { ...allOn, maintenanceDue: false })).toEqual([
      'REALTIME',
    ]);
    // Another switch does not matter
    expect(channelsFor('booking.quote_proposed', { ...allOn, visitReminder: false })).toEqual([
      'REALTIME',
      'PUSH',
    ]);
  });

  it('cannot switch off the welcome and booking status updates', () => {
    expect(preferenceFor('account.welcome')).toBeUndefined();
    expect(preferenceFor('booking.status_changed')).toBeUndefined();
    const allOff = { visitReminder: false, quote: false, maintenanceDue: false };
    expect(channelsFor('booking.status_changed', allOff)).toEqual(['REALTIME', 'PUSH']);
  });

  it('always pushes a job offer', () => {
    expect(preferenceFor('dispatch.offer_created')).toBeUndefined();
    const allOff = { visitReminder: false, quote: false, maintenanceDue: false };
    expect(channelsFor('dispatch.offer_created', allOff)).toEqual(['REALTIME', 'PUSH']);
  });

  describe('pushOptionsFor', () => {
    const now = Date.parse('2026-12-10T02:00:00.000Z');
    const offer = (expiresAt: string) => ({ bookingId: 'b1', offerId: 'o1', expiresAt });

    it('adds the buttons, the channel and the deadline to a job offer', () => {
      const expiresAt = '2026-12-10T02:01:30.500Z';
      expect(pushOptionsFor('dispatch.offer_created', offer(expiresAt), now)).toEqual({
        categoryId: 'job_offer',
        channelId: 'job-offers',
        expiration: Math.floor(Date.parse(expiresAt) / 1000),
      });
    });

    it.each(['2026-12-10T01:59:59.000Z', '2026-12-10T02:00:00.000Z'])(
      'drops a job offer whose deadline %s has passed',
      (expiresAt) => {
        expect(pushOptionsFor('dispatch.offer_created', offer(expiresAt), now)).toBeNull();
      },
    );

    it('adds nothing to other pushes', () => {
      expect(
        pushOptionsFor(
          'booking.status_changed',
          { bookingId: 'b1', status: 'ASSIGNED', audience: 'TECHNICIAN' },
          now,
        ),
      ).toEqual({});
    });
  });

  it('bài mới: người theo dõi chỉ thấy trong app, bạn bè có thêm push', () => {
    expect(channelsFor('community.new_post', null)).toEqual(['REALTIME']);
    expect(channelsFor('community.friend_post', null)).toEqual(['REALTIME', 'PUSH']);
  });
});
