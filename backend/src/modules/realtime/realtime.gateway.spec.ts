import { Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import type { Namespace } from 'socket.io';
import type { AppConfig } from '../../common/config/app-config';
import type { TokenService } from '../identity';
import { RealtimeGateway } from './realtime.gateway';
import type { RealtimeSocket } from './realtime.types';
import { RoomAccessRegistry } from './room-access.registry';

const user = { id: 'user-1', role: 'CUSTOMER' as const, sessionId: 'session-1' };
const resourceId = '0193a1b2-0000-7000-8000-000000000001';

function setup({ tokens = {}, maxSockets = 5 }: { tokens?: object; maxSockets?: number } = {}) {
  const rooms = new RoomAccessRegistry();
  const redis = { set: jest.fn().mockResolvedValue('OK') };
  const config = { get: jest.fn().mockReturnValue(maxSockets) };
  const gateway = new RealtimeGateway(
    tokens as TokenService,
    rooms,
    redis as unknown as Redis,
    config as unknown as AppConfig,
  );
  const socket = {
    data: { user, tokenExpiresAt: Date.now() + 60_000 },
    join: jest.fn(),
    emit: jest.fn(),
    once: jest.fn(),
    disconnect: jest.fn(),
  };
  return { rooms, gateway, redis, config, socket, asSocket: socket as unknown as RealtimeSocket };
}

describe('RealtimeGateway', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('registers the handshake check first, then the per-user socket cap that needs its user', async () => {
    const verifyAccessToken = jest
      .fn()
      .mockResolvedValue({ sub: 'user-1', role: 'CUSTOMER', sid: 'session-1', exp: 2_000_000_000 });
    const { gateway, config } = setup({ tokens: { verifyAccessToken }, maxSockets: 2 });
    const use = jest.fn();
    const fetchSockets = jest.fn().mockResolvedValue([{}, {}]);
    const namespace = { use, in: jest.fn().mockReturnValue({ fetchSockets }) };

    gateway.afterInit(namespace as unknown as Namespace);

    expect(config.get).toHaveBeenCalledWith('REALTIME_MAX_SOCKETS_PER_USER');
    expect(use).toHaveBeenCalledTimes(2);
    // Run them in the order they were registered, as Socket.IO does
    const [authenticate, limitConnections] = use.mock.calls.map(([middleware]) => middleware);
    const joining = { conn: { close: jest.fn() }, handshake: { auth: { token: 't' } }, data: {} };
    const authenticated = jest.fn();
    const limited = jest.fn();
    await authenticate(joining, authenticated);
    await limitConnections(joining, limited);
    expect(authenticated).toHaveBeenCalledWith();
    expect(limited.mock.calls[0][0].data).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('joins the user room before announcing ready', async () => {
    const { gateway, socket, asSocket } = setup();

    await gateway.handleConnection(asSocket);

    expect(socket.join).toHaveBeenCalledWith('user:user-1');
    expect(socket.emit).toHaveBeenCalledWith('realtime.ready', { servedBy: expect.any(String) });
    expect(socket.join.mock.invocationCallOrder[0]).toBeLessThan(
      socket.emit.mock.invocationCallOrder[0]!,
    );
  });

  describe('token expiry', () => {
    it('closes the connection when the token expires', async () => {
      const { gateway, socket, asSocket } = setup();
      socket.data.tokenExpiresAt = Date.now() + 60_000;

      await gateway.handleConnection(asSocket);

      jest.advanceTimersByTime(59_999);
      expect(socket.disconnect).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(socket.disconnect).toHaveBeenCalledWith(true);
    });

    it('closes the connection at once when the token has already expired', async () => {
      const { gateway, socket, asSocket } = setup();
      socket.data.tokenExpiresAt = Date.now() - 5_000;

      await gateway.handleConnection(asSocket);
      jest.advanceTimersByTime(0);

      expect(socket.disconnect).toHaveBeenCalledWith(true);
    });

    it('does nothing at expiry for a socket that has already disconnected', async () => {
      const { gateway, socket, asSocket } = setup();
      await gateway.handleConnection(asSocket);

      expect(socket.once).toHaveBeenCalledWith('disconnect', expect.any(Function));
      socket.once.mock.calls[0][1]();
      jest.advanceTimersByTime(120_000);

      expect(socket.disconnect).not.toHaveBeenCalled();
    });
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

    it('answers RATE_LIMITED, without asking the checker, while five calls are in flight', async () => {
      const { rooms, gateway, asSocket } = setup();
      const finish: Array<(allowed: boolean) => void> = [];
      const checker = jest.fn(() => new Promise<boolean>((resolve) => finish.push(resolve)));
      rooms.register(kind, checker);

      const inFlight = Array.from({ length: 5 }, () =>
        gateway[handler](asSocket, { [key]: resourceId }),
      );
      const ack = await gateway[handler](asSocket, { [key]: resourceId });

      expect(ack).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
      expect(checker).toHaveBeenCalledTimes(5);
      finish.forEach((resolve) => resolve(true));
      await Promise.all(inFlight);
    });

    it('frees the slot when the checker fails', async () => {
      const { rooms, gateway, asSocket } = setup();
      rooms.register(kind, async () => {
        throw new Error('database is down');
      });

      const acks = [];
      for (let i = 0; i < 6; i++)
        acks.push(await gateway[handler](asSocket, { [key]: resourceId }));

      expect(acks.map((ack) => ('code' in ack ? ack.code : 'ok'))).toEqual(
        Array(6).fill('INTERNAL'),
      );
    });

    it('counts malformed payloads too, and accepts calls again after 10 seconds', async () => {
      const { rooms, gateway, asSocket } = setup();
      rooms.register(kind, async () => true);

      for (let i = 0; i < 20; i++) await gateway[handler](asSocket, undefined);
      expect(await gateway[handler](asSocket, { [key]: resourceId })).toMatchObject({
        ok: false,
        code: 'RATE_LIMITED',
      });

      jest.advanceTimersByTime(10_000);
      expect(await gateway[handler](asSocket, { [key]: resourceId })).toEqual({ ok: true });
    });
  });
});
