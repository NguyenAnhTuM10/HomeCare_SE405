import { Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import type { TokenService } from '../identity';
import { RealtimeGateway } from './realtime.gateway';
import type { RealtimeSocket } from './realtime.types';
import { RoomAccessRegistry } from './room-access.registry';

const user = { id: 'user-1', role: 'CUSTOMER' as const, sessionId: 'session-1' };
const resourceId = '0193a1b2-0000-7000-8000-000000000001';

function setup() {
  const rooms = new RoomAccessRegistry();
  const redis = { set: jest.fn().mockResolvedValue('OK') };
  const gateway = new RealtimeGateway({} as TokenService, rooms, redis as unknown as Redis);
  const socket = { data: { user }, join: jest.fn(), emit: jest.fn() };
  return { rooms, gateway, redis, socket, asSocket: socket as unknown as RealtimeSocket };
}

describe('RealtimeGateway', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('joins the user room before announcing ready', async () => {
    const { gateway, socket, asSocket } = setup();

    await gateway.handleConnection(asSocket);

    expect(socket.join).toHaveBeenCalledWith('user:user-1');
    expect(socket.emit).toHaveBeenCalledWith('realtime.ready', { servedBy: expect.any(String) });
    expect(socket.join.mock.invocationCallOrder[0]).toBeLessThan(
      socket.emit.mock.invocationCallOrder[0]!,
    );
  });

  it.each([
    ['sends one pong to the user room', 'OK', 1],
    ['stays silent during the cooldown', null, 0],
  ])('realtime.ping %s', async (_name, reserved, pongs) => {
    const { gateway, redis, asSocket } = setup();
    redis.set.mockResolvedValue(reserved);
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    Object.assign(gateway, { namespace: { to } });

    await gateway.ping(asSocket);

    expect(redis.set).toHaveBeenCalledWith('realtime:ping:user-1', '1', 'PX', 1000, 'NX');
    expect(emit).toHaveBeenCalledTimes(pongs);
    if (pongs) expect(to).toHaveBeenCalledWith('user:user-1');
  });

  describe.each([
    { kind: 'booking' as const, handler: 'watchBooking' as const, key: 'bookingId' },
    { kind: 'ticket' as const, handler: 'watchTicket' as const, key: 'ticketId' },
  ])('$kind.watch', ({ kind, handler, key }) => {
    it.each([
      ['no payload', undefined],
      ['an id that is not a UUID', { [key]: '1' }],
      ['an extra field', { [key]: resourceId, userId: 'someone-else' }],
    ])('rejects %s without asking the checker', async (_name, body) => {
      const { rooms, gateway, socket, asSocket } = setup();
      const checker = jest.fn().mockResolvedValue(true);
      rooms.register(kind, checker);

      const ack = await gateway[handler](asSocket, body);

      expect(ack).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' });
      expect(checker).not.toHaveBeenCalled();
      expect(socket.join).not.toHaveBeenCalled();
    });

    it('answers NOT_FOUND when the checker says no', async () => {
      const { rooms, gateway, socket, asSocket } = setup();
      rooms.register(kind, async () => false);

      const ack = await gateway[handler](asSocket, { [key]: resourceId });

      expect(ack).toMatchObject({ ok: false, code: 'NOT_FOUND' });
      expect(socket.join).not.toHaveBeenCalled();
    });

    it('joins the room when the checker says yes', async () => {
      const { rooms, gateway, socket, asSocket } = setup();
      const checker = jest.fn().mockResolvedValue(true);
      rooms.register(kind, checker);

      const ack = await gateway[handler](asSocket, { [key]: resourceId });

      expect(ack).toEqual({ ok: true });
      expect(checker).toHaveBeenCalledWith(user, resourceId);
      expect(socket.join).toHaveBeenCalledWith(`${kind}:${resourceId}`);
    });

    it('answers INTERNAL and does not join when the checker fails', async () => {
      const { rooms, gateway, socket, asSocket } = setup();
      rooms.register(kind, async () => {
        throw new Error('database is down');
      });

      const ack = await gateway[handler](asSocket, { [key]: resourceId });

      expect(ack).toMatchObject({ ok: false, code: 'INTERNAL' });
      expect(JSON.stringify(ack)).not.toContain('database is down');
      expect(socket.join).not.toHaveBeenCalled();
    });
  });
});
