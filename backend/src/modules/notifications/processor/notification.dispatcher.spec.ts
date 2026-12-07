import { Logger } from '@nestjs/common';
import type { AppConfig } from '../../../common/config/app-config';
import type { RealtimeEmitter } from '../../realtime';
import type { NotificationRepository } from '../repository/notification.repository';
import { MAX_ATTEMPTS, NotificationDispatcher } from './notification.dispatcher';

describe('NotificationDispatcher', () => {
  const claimDueDeliveries = jest.fn();
  const findDeliveries = jest.fn();
  const markDeliverySent = jest.fn();
  const markDeliveryFailed = jest.fn();
  const emitToUser = jest.fn();
  const dispatcher = new NotificationDispatcher(
    {
      claimDueDeliveries,
      findDeliveries,
      markDeliverySent,
      markDeliveryFailed,
    } as unknown as NotificationRepository,
    { emitToUser } as unknown as RealtimeEmitter,
    {} as AppConfig,
  );

  const claim = (attempts: number) => {
    claimDueDeliveries.mockResolvedValue(['d1']);
    findDeliveries.mockResolvedValue([
      {
        id: 'd1',
        attempts,
        notification: {
          id: 'n1',
          userId: 'u1',
          type: 'account.welcome',
          title: 'Chào',
          body: 'Xin chào',
          data: null,
          readAt: null,
          createdAt: new Date('2026-12-04T00:00:00Z'),
        },
      },
    ]);
  };

  beforeAll(() => jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));
  beforeEach(() => {
    jest.clearAllMocks();
    emitToUser.mockResolvedValue(undefined);
  });

  it('does nothing when no delivery is due', async () => {
    claimDueDeliveries.mockResolvedValue([]);
    await expect(dispatcher.tick()).resolves.toBe(0);
    expect(findDeliveries).not.toHaveBeenCalled();
  });

  it('emits to the owner and marks the delivery sent', async () => {
    claim(1);
    await expect(dispatcher.tick()).resolves.toBe(1);
    expect(emitToUser).toHaveBeenCalledWith(
      'u1',
      'notification.created',
      expect.objectContaining({ id: 'n1', createdAt: '2026-12-04T00:00:00.000Z' }),
    );
    expect(markDeliverySent).toHaveBeenCalledWith('d1');
  });

  it.each([
    [1, 'PENDING'],
    [MAX_ATTEMPTS, 'FAILED'],
  ])('after failed attempt %i the delivery is %s', async (attempts, status) => {
    claim(attempts);
    emitToUser.mockRejectedValue(new Error('redis down'));
    await expect(dispatcher.tick()).resolves.toBe(0);
    expect(markDeliveryFailed).toHaveBeenCalledWith(
      'd1',
      status,
      expect.any(Date),
      'Error: redis down',
    );
  });
});
