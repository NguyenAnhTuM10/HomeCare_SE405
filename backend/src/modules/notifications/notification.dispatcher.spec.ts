import { Logger } from '@nestjs/common';
import type { AppConfig } from '../../common/config/app-config';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { RealtimeEmitter } from '../realtime';
import { MAX_ATTEMPTS, NotificationDispatcher } from './notification.dispatcher';

describe('NotificationDispatcher', () => {
  const queryRaw = jest.fn();
  const findMany = jest.fn();
  const update = jest.fn();
  const emitToUser = jest.fn();
  const dispatcher = new NotificationDispatcher(
    {
      $queryRaw: queryRaw,
      notificationDelivery: { findMany, update },
    } as unknown as PrismaService,
    { emitToUser } as unknown as RealtimeEmitter,
    {} as AppConfig,
  );

  const claim = (attempts: number) => {
    queryRaw.mockResolvedValue([{ id: 'd1' }]);
    findMany.mockResolvedValue([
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

  it('emits to the owner and marks the delivery sent', async () => {
    claim(1);
    await expect(dispatcher.tick()).resolves.toBe(1);
    expect(emitToUser).toHaveBeenCalledWith(
      'u1',
      'notification.created',
      expect.objectContaining({ id: 'n1', createdAt: '2026-12-04T00:00:00.000Z' }),
    );
    expect(update).toHaveBeenCalledWith({
      where: { id: 'd1' },
      data: { status: 'SENT', lastError: null },
    });
  });

  it.each([
    [1, 'PENDING'],
    [MAX_ATTEMPTS, 'FAILED'],
  ])('after failed attempt %i the delivery is %s', async (attempts, status) => {
    claim(attempts);
    emitToUser.mockRejectedValue(new Error('redis down'));
    await expect(dispatcher.tick()).resolves.toBe(0);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'd1' },
      data: expect.objectContaining({ status, lastError: 'Error: redis down' }),
    });
  });
});
