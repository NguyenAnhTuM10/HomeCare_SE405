// Unit listener thông báo, gồm người nhận và khóa chống gửi lặp của HC-105.
import type { BookingStatusChanged, DispatchOfferCreated } from '@homecare/shared';
import type { NotificationsService } from '../service/notifications.service';
import { NotificationsListener } from './notifications.listener';

describe('NotificationsListener', () => {
  const send = jest.fn();
  const listener = new NotificationsListener({ send } as unknown as NotificationsService);
  const meta = { eventId: 'e1' };
  // Same shape as bookingStatusChangedSchema (HC-18)
  const booking: BookingStatusChanged = {
    bookingId: '00000000-0000-7000-8000-000000000001',
    from: 'PENDING_DISPATCH',
    to: 'ASSIGNED',
    actorId: 'tech',
    actorRole: 'TECHNICIAN',
    version: 2,
    customerId: 'customer',
    technicianId: 'tech',
  };

  beforeEach(() => send.mockReset());

  // PAY-6: Outbox phát lại giữ cùng khóa và chỉ chuyển số tiền cùng ID lịch cho khách.
  it('sends cash collection to the customer with a stable deduplication key', async () => {
    const customerId = '00000000-0000-7000-8000-000000000002';
    const data = { bookingId: booking.bookingId, amount: 215_000 };
    const event = {
      ...data,
      customerId,
      paymentId: '00000000-0000-7000-8000-000000000003',
    };
    await listener.onCashCollected({ ...event, autoConfirmAt: '2026-12-21T08:00:00.000Z' }, meta);
    expect(send).not.toHaveBeenCalled();
    await listener.onCashCollected(event, meta);
    await listener.onCashCollected(event, meta);
    expect(send.mock.calls).toEqual([
      [customerId, 'payment.cash_collected', data, { dedupeKey: `e1:${customerId}` }],
      [customerId, 'payment.cash_collected', data, { dedupeKey: `e1:${customerId}` }],
    ]);
  });

  it('báo bình luận cho người được trả lời và chủ bài, mỗi người một tin', async () => {
    const [postId, postAuthorId, repliedUserId] = [1, 2, 3].map(
      (n) => `00000000-0000-7000-8000-00000000000${n}`,
    );
    const event = { postId, name: 'Hà T.', postAuthorId, repliedUserId };
    await listener.onCommunityComment(event, meta);
    const data = { postId, name: 'Hà T.' };
    expect(send.mock.calls).toEqual([
      [repliedUserId, 'community.replied', data, { dedupeKey: `e1:${repliedUserId}` }],
      [postAuthorId, 'community.commented', data, { dedupeKey: `e1:${postAuthorId}` }],
    ]);
    send.mockReset();
    await listener.onCommunityComment({ ...event, postAuthorId: null, repliedUserId: null }, meta);
    expect(send).not.toHaveBeenCalled();
  });

  it('mạng xã hội: theo dõi chống trùng theo cặp, lời mời và chấp nhận theo sự kiện', async () => {
    const [followerId, followedId, id] = [1, 2, 3].map(
      (n) => `00000000-0000-7000-8000-00000000000${n}`,
    );
    const name = 'Hà T.';
    await listener.onSocialFollowed({ followerId, followedId, publicId: id, name });
    const event = { recipientId: followedId, threadId: id, name };
    await listener.onMessageRequest(event, meta);
    await listener.onRequestAccepted(event, meta);
    const key = { dedupeKey: `e1:${followedId}` };
    const data = { threadId: id, name };
    expect(send.mock.calls).toEqual([
      [
        followedId,
        'social.followed',
        { publicId: id, name },
        { dedupeKey: `social.followed:${followerId}:${followedId}` },
      ],
      [followedId, 'social.message_request', data, key],
      [followedId, 'social.request_accepted', data, key],
    ]);
  });

  it('welcomes a new user once per event', async () => {
    await listener.onUserRegistered({ userId: 'u1', fullName: 'Bảo' }, meta);
    expect(send).toHaveBeenCalledWith(
      'u1',
      'account.welcome',
      { fullName: 'Bảo' },
      { dedupeKey: 'e1:u1' },
    );
  });

  it('tells both the customer and the technician about an assignment', async () => {
    await listener.onBookingStatusChanged(booking, meta);
    expect(send.mock.calls).toEqual([
      [
        'customer',
        'booking.status_changed',
        { bookingId: booking.bookingId, status: 'ASSIGNED', audience: 'CUSTOMER' },
        { dedupeKey: 'e1:customer' },
      ],
      [
        'tech',
        'booking.status_changed',
        { bookingId: booking.bookingId, status: 'ASSIGNED', audience: 'TECHNICIAN' },
        { dedupeKey: 'e1:tech' },
      ],
    ]);
  });

  it('tells only the customer that the technician is on the way', async () => {
    await listener.onBookingStatusChanged(
      { ...booking, from: 'ASSIGNED', to: 'EN_ROUTE', version: 3 },
      meta,
    );
    expect(send.mock.calls.map(([userId]) => userId)).toEqual(['customer']);
  });

  it('skips the technician when none is assigned', async () => {
    await listener.onBookingStatusChanged(
      {
        ...booking,
        to: 'CANCELLED',
        technicianId: null,
        actorId: 'customer',
        actorRole: 'CUSTOMER',
        reasonCode: 'CUSTOMER_CHANGED_MIND',
      },
      meta,
    );
    expect(send.mock.calls.map(([userId]) => userId)).toEqual(['customer']);
  });

  it('tells the offered technician about a new job offer once per event', async () => {
    const offer: DispatchOfferCreated = {
      bookingId: booking.bookingId,
      version: 1,
      offerId: '00000000-0000-7000-8000-000000000002',
      technicianId: 'tech',
      expiresAt: '2026-12-10T02:30:00.000Z',
    };
    await listener.onDispatchOfferCreated(offer, meta);
    // `version` is the dispatcher's lock, not something the app needs
    expect(send.mock.calls).toEqual([
      [
        'tech',
        'dispatch.offer_created',
        { bookingId: offer.bookingId, offerId: offer.offerId, expiresAt: offer.expiresAt },
        { dedupeKey: 'e1:tech' },
      ],
    ]);
  });

  it('tells the customer about a cycle maintenance reminder with the device name', async () => {
    const event = {
      userId: '00000000-0000-7000-8000-000000000010',
      deviceId: '00000000-0000-7000-8000-000000000011',
      deviceName: 'Máy lạnh phòng ngủ',
      reminderId: '00000000-0000-7000-8000-000000000012',
      dueDate: '2026-12-22',
      cycleDays: 90,
    };
    await listener.onDeviceMaintenanceDue(event, meta);
    expect(send.mock.calls).toEqual([
      [
        event.userId,
        'device.maintenance_due',
        { deviceId: event.deviceId, deviceName: event.deviceName },
        { dedupeKey: `e1:${event.userId}` },
      ],
    ]);
  });

  it('lets a failure through so the outbox retries the event', async () => {
    send.mockRejectedValue(new Error('db down'));
    await expect(
      listener.onUserRegistered({ userId: 'u1', fullName: 'Bảo' }, meta),
    ).rejects.toThrow('db down');
  });
});
