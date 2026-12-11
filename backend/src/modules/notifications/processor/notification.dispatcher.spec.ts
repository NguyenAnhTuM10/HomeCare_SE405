import { Logger } from '@nestjs/common';
import type { AppConfig } from '../../../common/config/app-config';
import { MAIL_MAX_CONNECTIONS } from '../../../infra/mail';
import type { DeliveryChannel } from '../domain/notification.channels';
import type { NotificationRepository } from '../repository/notification.repository';
import type { NotificationSender } from '../service/notification-sender.service';
import { MAX_ATTEMPTS, NotificationDispatcher, retryDelayMs } from './notification.dispatcher';

describe('NotificationDispatcher', () => {
  const claimDueDeliveries = jest.fn();
  const markDeliverySent = jest.fn();
  const markDeliverySkipped = jest.fn();
  const markDeliveryFailed = jest.fn();
  const deliver = jest.fn();
  const dispatcher = new NotificationDispatcher(
    {
      claimDueDeliveries,
      markDeliverySent,
      markDeliverySkipped,
      markDeliveryFailed,
    } as unknown as NotificationRepository,
    { deliver } as unknown as NotificationSender,
    {} as AppConfig,
  );

  const notification = {
    id: 'n1',
    userId: 'u1',
    type: 'account.welcome',
    title: 'Chào',
    body: 'Xin chào',
    data: null,
    readAt: null,
    createdAt: new Date('2026-12-04T00:00:00Z'),
  };

  const delivery = (id: string, channel: DeliveryChannel, attempts = 1) => ({
    id,
    channel,
    attempts,
    notification,
  });

  const CHANNELS: DeliveryChannel[] = ['REALTIME', 'PUSH', 'EMAIL'];
  // What the next claims of a channel return, one batch per claim; then nothing is due
  const batches: Record<DeliveryChannel, Array<ReturnType<typeof delivery>[]>> = {
    REALTIME: [],
    PUSH: [],
    EMAIL: [],
  };
  const due = (channel: DeliveryChannel, ...rows: Array<ReturnType<typeof delivery>>) =>
    batches[channel].push(rows);
  const claimsOf = (channel: DeliveryChannel) =>
    claimDueDeliveries.mock.calls.filter(([claimed]) => claimed === channel);

  beforeAll(() => jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));
  beforeEach(() => {
    jest.clearAllMocks();
    CHANNELS.forEach((channel) => (batches[channel] = []));
    claimDueDeliveries.mockImplementation((channel: DeliveryChannel) =>
      Promise.resolve(batches[channel].shift() ?? []),
    );
    deliver.mockResolvedValue({ status: 'SENT' });
    markDeliverySent.mockResolvedValue(true);
    markDeliverySkipped.mockResolvedValue(true);
    markDeliveryFailed.mockResolvedValue(true);
  });

  it('does nothing when no delivery is due', async () => {
    await expect(dispatcher.tick()).resolves.toBe(0);
    expect(deliver).not.toHaveBeenCalled();
  });

  it('sends over the delivery channel and marks it sent', async () => {
    due('PUSH', delivery('d1', 'PUSH'));
    await expect(dispatcher.tick()).resolves.toBe(1);
    expect(deliver).toHaveBeenCalledWith('PUSH', notification);
    expect(markDeliverySent).toHaveBeenCalledWith('d1', 1);
  });

  it('marks a delivery with nowhere to go as skipped, with the reason', async () => {
    due('EMAIL', delivery('d1', 'EMAIL'));
    deliver.mockResolvedValue({ status: 'SKIPPED', reason: 'No email address' });
    await expect(dispatcher.tick()).resolves.toBe(1);
    expect(markDeliverySkipped).toHaveBeenCalledWith('d1', 1, 'No email address');
    expect(markDeliverySent).not.toHaveBeenCalled();
  });

  it.each([
    [1, 'PENDING'],
    [MAX_ATTEMPTS, 'FAILED'],
  ])('after failed attempt %i the delivery is %s', async (attempts, status) => {
    due('REALTIME', delivery('d1', 'REALTIME', attempts));
    deliver.mockRejectedValue(new Error('redis down'));
    await expect(dispatcher.tick()).resolves.toBe(0);
    expect(markDeliveryFailed).toHaveBeenCalledWith(
      'd1',
      attempts,
      status,
      expect.any(Date),
      'Error: redis down',
    );
  });

  it('waits longer between attempts for push and email than for realtime', () => {
    const delays = (channel: DeliveryChannel) =>
      [1, 2, 3, 4].map((attempts) => retryDelayMs(channel, attempts) / 1000);
    expect(delays('REALTIME')).toEqual([2, 4, 8, 16]);
    expect(delays('PUSH')).toEqual([30, 60, 120, 240]);
    expect(delays('EMAIL')).toEqual([30, 60, 120, 240]);
  });

  it('claims only as many emails as the mail pool sends at once', async () => {
    await dispatcher.tick();
    expect(claimDueDeliveries).toHaveBeenCalledWith('EMAIL', MAIL_MAX_CONNECTIONS, 60);
    expect(claimDueDeliveries).toHaveBeenCalledWith('REALTIME', 50, 60);
    expect(claimDueDeliveries).toHaveBeenCalledWith('PUSH', 50, 60);
  });

  it('keeps claiming while a full batch comes back', async () => {
    const ids = Array.from({ length: MAIL_MAX_CONNECTIONS + 1 }, (_, i) => `d${i}`);
    due('EMAIL', ...ids.slice(0, MAIL_MAX_CONNECTIONS).map((id) => delivery(id, 'EMAIL')));
    due('EMAIL', delivery('last', 'EMAIL'));
    await expect(dispatcher.tick()).resolves.toBe(ids.length);
    expect(claimsOf('EMAIL')).toHaveLength(2);
  });

  it('sends a batch in parallel, so one slow delivery does not hold up the rest', async () => {
    due('PUSH', delivery('d1', 'PUSH'), delivery('d2', 'PUSH'));
    let releaseSlow!: () => void;
    deliver.mockImplementationOnce(
      () => new Promise((resolve) => (releaseSlow = () => resolve({ status: 'SENT' }))),
    );

    const tick = dispatcher.tick('PUSH');
    await new Promise(setImmediate);
    expect(markDeliverySent).toHaveBeenCalledTimes(1);
    expect(markDeliverySent).toHaveBeenCalledWith('d2', 1);
    releaseSlow();
    await expect(tick).resolves.toBe(2);
  });

  it('lets a slow email wait without holding up the other channels', async () => {
    due('EMAIL', delivery('mail', 'EMAIL'));
    due('REALTIME', delivery('live', 'REALTIME'));
    let releaseEmail!: () => void;
    deliver.mockImplementation((channel: DeliveryChannel) =>
      channel === 'EMAIL'
        ? new Promise((resolve) => (releaseEmail = () => resolve({ status: 'SENT' })))
        : Promise.resolve({ status: 'SENT' }),
    );

    const tick = dispatcher.tick();
    await new Promise(setImmediate);
    expect(markDeliverySent).toHaveBeenCalledWith('live', 1);

    // The email is still going out: the next poll claims nothing more for it
    await expect(dispatcher.tick()).resolves.toBe(0);
    expect(claimsOf('EMAIL')).toHaveLength(1);
    expect(claimsOf('REALTIME')).toHaveLength(2);

    releaseEmail();
    await expect(tick).resolves.toBe(2);
  });

  it.each([
    ['sent', () => markDeliverySent],
    ['skipped', () => markDeliverySkipped],
  ])('does not count a %s result whose claim was lost', async (outcome, mark) => {
    due('EMAIL', delivery('d1', 'EMAIL'));
    deliver.mockResolvedValue(
      outcome === 'sent' ? { status: 'SENT' } : { status: 'SKIPPED', reason: 'No email address' },
    );
    mark().mockResolvedValue(false);
    await expect(dispatcher.tick()).resolves.toBe(0);
    expect(markDeliveryFailed).not.toHaveBeenCalled();
  });

  it('does not touch a delivery that another worker claimed again, even when sending failed', async () => {
    due('EMAIL', delivery('d1', 'EMAIL', 2));
    deliver.mockRejectedValue(new Error('SMTP send failed: ETIMEDOUT'));
    markDeliveryFailed.mockResolvedValue(false);
    await expect(dispatcher.tick()).resolves.toBe(0);
    // The claim it holds is attempt 2: the result only applies while that is still the latest
    expect(markDeliveryFailed).toHaveBeenCalledWith(
      'd1',
      2,
      'PENDING',
      expect.any(Date),
      'Error: SMTP send failed: ETIMEDOUT',
    );
  });
});
