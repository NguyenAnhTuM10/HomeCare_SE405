import { Logger } from '@nestjs/common';
import type { AppConfig } from '../../../common/config/app-config';
import type { NotificationRepository } from '../repository/notification.repository';
import type { NotificationSender } from '../service/notification-sender.service';
import { MAX_ATTEMPTS, NotificationDispatcher, retryDelayMs } from './notification.dispatcher';

describe('NotificationDispatcher', () => {
  const claimDueDeliveries = jest.fn();
  const findDeliveries = jest.fn();
  const markDeliverySent = jest.fn();
  const markDeliverySkipped = jest.fn();
  const markDeliveryFailed = jest.fn();
  const deliver = jest.fn();
  const dispatcher = new NotificationDispatcher(
    {
      claimDueDeliveries,
      findDeliveries,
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

  const claim = (attempts: number, channel = 'REALTIME') => {
    claimDueDeliveries.mockResolvedValue(['d1']);
    findDeliveries.mockResolvedValue([{ id: 'd1', channel, attempts, notification }]);
  };

  beforeAll(() => jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));
  beforeEach(() => {
    jest.clearAllMocks();
    deliver.mockResolvedValue({ status: 'SENT' });
  });

  it('does nothing when no delivery is due', async () => {
    claimDueDeliveries.mockResolvedValue([]);
    await expect(dispatcher.tick()).resolves.toBe(0);
    expect(findDeliveries).not.toHaveBeenCalled();
  });

  it('sends over the delivery channel and marks it sent', async () => {
    claim(1, 'PUSH');
    await expect(dispatcher.tick()).resolves.toBe(1);
    expect(deliver).toHaveBeenCalledWith('PUSH', notification);
    expect(markDeliverySent).toHaveBeenCalledWith('d1');
  });

  it('marks a delivery with nowhere to go as skipped, with the reason', async () => {
    claim(1, 'EMAIL');
    deliver.mockResolvedValue({ status: 'SKIPPED', reason: 'No email address' });
    await expect(dispatcher.tick()).resolves.toBe(1);
    expect(markDeliverySkipped).toHaveBeenCalledWith('d1', 'No email address');
    expect(markDeliverySent).not.toHaveBeenCalled();
  });

  it.each([
    [1, 'PENDING'],
    [MAX_ATTEMPTS, 'FAILED'],
  ])('after failed attempt %i the delivery is %s', async (attempts, status) => {
    claim(attempts);
    deliver.mockRejectedValue(new Error('redis down'));
    await expect(dispatcher.tick()).resolves.toBe(0);
    expect(markDeliveryFailed).toHaveBeenCalledWith(
      'd1',
      status,
      expect.any(Date),
      'Error: redis down',
    );
  });

  it('waits longer between attempts for push and email than for realtime', () => {
    const delays = (channel: 'REALTIME' | 'PUSH' | 'EMAIL') =>
      [1, 2, 3, 4].map((attempts) => retryDelayMs(channel, attempts) / 1000);
    expect(delays('REALTIME')).toEqual([2, 4, 8, 16]);
    expect(delays('PUSH')).toEqual([30, 60, 120, 240]);
    expect(delays('EMAIL')).toEqual([30, 60, 120, 240]);
  });

  it('sends a batch in parallel, so one slow delivery does not hold up the rest', async () => {
    claimDueDeliveries.mockResolvedValue(['d1', 'd2']);
    findDeliveries.mockResolvedValue([
      { id: 'd1', channel: 'EMAIL', attempts: 1, notification },
      { id: 'd2', channel: 'REALTIME', attempts: 1, notification },
    ]);
    let releaseEmail!: () => void;
    deliver.mockImplementation((channel: string) =>
      channel === 'EMAIL'
        ? new Promise((resolve) => (releaseEmail = () => resolve({ status: 'SENT' })))
        : Promise.resolve({ status: 'SENT' }),
    );

    const tick = dispatcher.tick();
    await new Promise(setImmediate);
    expect(markDeliverySent).toHaveBeenCalledWith('d2');
    releaseEmail();
    await expect(tick).resolves.toBe(2);
  });
});
