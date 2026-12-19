import { ServerEvent } from '@homecare/shared';
import type Redis from 'ioredis';
import { RealtimeEmitter } from './realtime.emitter';

describe('RealtimeEmitter', () => {
  const publish = jest.fn();
  const emitter = new RealtimeEmitter({ publish } as unknown as Redis);

  beforeEach(() => publish.mockReset());

  it('publishes to the channel the Socket.IO Redis adapter listens on for that user', async () => {
    publish.mockResolvedValue(1);
    await emitter.emitToUser('u1', ServerEvent.NOTIFICATION_CREATED, { id: 'n1' });
    expect(publish).toHaveBeenCalledWith('socket.io#/realtime#user:u1#', expect.any(Buffer));
  });

  it('publishes to the ticket room', async () => {
    publish.mockResolvedValue(1);
    await emitter.emitToTicket('t1', ServerEvent.SUPPORT_TICKET_UPDATED, { id: 't1' });
    expect(publish).toHaveBeenCalledWith('socket.io#/realtime#ticket:t1#', expect.any(Buffer));
  });

  it('rejects when Redis refuses the publish', async () => {
    publish.mockRejectedValue(new Error('Connection is closed.'));
    await expect(
      emitter.emitToUser('u1', ServerEvent.NOTIFICATION_CREATED, { id: 'n1' }),
    ).rejects.toThrow('Connection is closed.');
  });
});
