import type { MailService } from '../../../infra/mail';
import type { Notification } from '../../../generated/prisma/client';
import type { UserDirectoryService } from '../../identity';
import type { RealtimeEmitter } from '../../realtime';
import type { ExpoPushClient } from '../client/expo-push.client';
import type { NotificationSettingsRepository } from '../repository/notification-settings.repository';
import { NotificationSender } from './notification-sender.service';

describe('NotificationSender', () => {
  const emitToUser = jest.fn();
  const pushSend = jest.fn();
  const mailSend = jest.fn();
  const getContact = jest.fn();
  const activeSessionIds = jest.fn();
  const findPushTokens = jest.fn();
  const deletePushTokens = jest.fn();
  const sender = new NotificationSender(
    { emitToUser } as unknown as RealtimeEmitter,
    { send: pushSend } as unknown as ExpoPushClient,
    { send: mailSend } as unknown as MailService,
    { getContact, activeSessionIds } as unknown as UserDirectoryService,
    { findPushTokens, deletePushTokens } as unknown as NotificationSettingsRepository,
  );

  const notification: Notification = {
    id: 'n1',
    userId: 'u1',
    type: 'booking.status_changed',
    title: 'Kỹ thuật viên đang đến',
    body: 'Kỹ thuật viên đang trên đường đến chỗ bạn.',
    data: { bookingId: 'b1', status: 'EN_ROUTE', audience: 'CUSTOMER' },
    dedupeKey: null,
    readAt: null,
    createdAt: new Date('2026-12-08T00:00:00Z'),
  };
  const phone = { sessionId: 's-phone', token: 'ExponentPushToken[phone]' };
  const tablet = { sessionId: 's-tablet', token: 'ExponentPushToken[tablet]' };
  const old = { sessionId: 's-old', token: 'ExponentPushToken[old]' };
  const ok = { status: 'ok', id: 't' };
  const gone = {
    status: 'error',
    message: 'not registered',
    details: { error: 'DeviceNotRegistered' },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    findPushTokens.mockResolvedValue([phone, tablet, old]);
    activeSessionIds.mockResolvedValue(['s-phone', 's-tablet']);
  });

  it('emits realtime to the owner', async () => {
    await expect(sender.deliver('REALTIME', notification)).resolves.toEqual({ status: 'SENT' });
    expect(emitToUser).toHaveBeenCalledWith(
      'u1',
      'notification.created',
      expect.objectContaining({ id: 'n1', type: 'booking.status_changed' }),
    );
  });

  it('pushes to signed-in devices only and forgets the tokens of ended sessions', async () => {
    pushSend.mockResolvedValue([ok, ok]);

    await expect(sender.deliver('PUSH', notification)).resolves.toEqual({ status: 'SENT' });

    const data = { bookingId: 'b1', status: 'EN_ROUTE', audience: 'CUSTOMER' };
    const message = { title: notification.title, body: notification.body };
    expect(pushSend).toHaveBeenCalledWith([
      {
        to: phone.token,
        ...message,
        data: { ...data, notificationId: 'n1', type: notification.type },
      },
      {
        to: tablet.token,
        ...message,
        data: { ...data, notificationId: 'n1', type: notification.type },
      },
    ]);
    expect(deletePushTokens).toHaveBeenCalledWith([old]);
  });

  it('skips when no signed-in device registered for push', async () => {
    activeSessionIds.mockResolvedValue([]);
    await expect(sender.deliver('PUSH', notification)).resolves.toEqual({
      status: 'SKIPPED',
      reason: 'No signed-in device with a push token',
    });
    expect(pushSend).not.toHaveBeenCalled();
    expect(deletePushTokens).toHaveBeenCalledWith([phone, tablet, old]);
  });

  it('forgets a device Expo no longer knows and counts the push as sent if another got it', async () => {
    pushSend.mockResolvedValue([gone, ok]);
    await expect(sender.deliver('PUSH', notification)).resolves.toEqual({ status: 'SENT' });
    expect(deletePushTokens).toHaveBeenLastCalledWith([phone]);
  });

  it('skips when every device is gone', async () => {
    pushSend.mockResolvedValue([gone, gone]);
    await expect(sender.deliver('PUSH', notification)).resolves.toEqual({
      status: 'SKIPPED',
      reason: 'Every device is no longer registered',
    });
  });

  it('retries when no device got it for another reason, without naming the tokens', async () => {
    const limited = {
      status: 'error',
      message: '"ExponentPushToken[phone]" is sending too many messages',
      details: { error: 'MessageRateExceeded' },
    };
    pushSend.mockResolvedValue([limited, gone]);
    const failure = sender.deliver('PUSH', notification);
    await expect(failure).rejects.toThrow('Expo push refused: MessageRateExceeded');
    await expect(failure).rejects.not.toThrow(/ExponentPushToken/);
  });

  it('retries when Expo did not take the request', async () => {
    pushSend.mockRejectedValue(new Error('Expo push request failed: HTTP 503'));
    await expect(sender.deliver('PUSH', notification)).rejects.toThrow('HTTP 503');
  });

  describe('job offer push (HC-97)', () => {
    const offer = (expiresAt: Date): Notification => ({
      ...notification,
      type: 'dispatch.offer_created',
      title: 'Có việc mới',
      body: 'Bạn có lời mời nhận việc mới.',
      data: { bookingId: 'b1', offerId: 'o1', expiresAt: expiresAt.toISOString() },
    });

    it('adds the Nhận / Từ chối buttons, the offer channel and the deadline', async () => {
      pushSend.mockResolvedValue([ok, ok]);
      const expiresAt = new Date(Date.now() + 10 * 60_000);
      const pending = offer(expiresAt);

      await expect(sender.deliver('PUSH', pending)).resolves.toEqual({ status: 'SENT' });

      const message = {
        title: pending.title,
        body: pending.body,
        data: {
          bookingId: 'b1',
          offerId: 'o1',
          expiresAt: expiresAt.toISOString(),
          notificationId: 'n1',
          type: 'dispatch.offer_created',
        },
        categoryId: 'job_offer',
        channelId: 'job-offers',
        expiration: Math.floor(expiresAt.getTime() / 1000),
      };
      expect(pushSend).toHaveBeenCalledWith([
        { to: phone.token, ...message },
        { to: tablet.token, ...message },
      ]);
    });

    it('skips an offer already past its deadline', async () => {
      await expect(sender.deliver('PUSH', offer(new Date(Date.now() - 1000)))).resolves.toEqual({
        status: 'SKIPPED',
        reason: 'Offer expired',
      });
      expect(findPushTokens).not.toHaveBeenCalled();
      expect(pushSend).not.toHaveBeenCalled();
    });
  });

  it('emails the address on the account', async () => {
    getContact.mockResolvedValue({ email: 'bao@example.com', fullName: 'Bảo' });
    await expect(sender.deliver('EMAIL', notification)).resolves.toEqual({ status: 'SENT' });
    expect(mailSend).toHaveBeenCalledWith({
      to: 'bao@example.com',
      subject: notification.title,
      text: notification.body,
    });
  });

  it.each([null, { email: null, fullName: 'Thợ' }])(
    'skips email without an address',
    async (contact) => {
      getContact.mockResolvedValue(contact);
      await expect(sender.deliver('EMAIL', notification)).resolves.toEqual({
        status: 'SKIPPED',
        reason: 'No email address',
      });
      expect(mailSend).not.toHaveBeenCalled();
    },
  );
});
