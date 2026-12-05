import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  AuthResponse,
  ClientEvent,
  RealtimeNamespace,
  Room,
  ServerEvent,
  UserRole,
  WatchAck,
} from '@homecare/shared';
import { io, Manager, Socket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { TokenService } from '../src/modules/identity';
import { RealtimeService, RoomAccessRegistry } from '../src/modules/realtime';
import { RealtimeGateway } from '../src/modules/realtime/realtime.gateway';

const API = '/api/v1';
const TIMEOUT_MS = 5000;
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

interface Replica {
  app: NestExpressApplication;
  url: string;
}

/** A full API instance on its own port. Two of them share only Postgres and Redis. */
async function startReplica(): Promise<Replica> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  const { port } = (app.getHttpServer() as Server).address() as AddressInfo;
  return { app, url: `http://127.0.0.1:${port}` };
}

describe('Realtime (e2e)', () => {
  /** Has stub room checkers, standing in for the booking and support modules */
  let a: Replica;
  /** No checker registered */
  let b: Replica;
  const sockets: Socket[] = [];
  const bookings = new Map<string, { customerId: string; technicianId: string }>();
  const tickets = new Map<string, { creatorId: string }>();

  beforeAll(async () => {
    a = await startReplica();
    b = await startReplica();

    const rooms = a.app.get(RoomAccessRegistry);
    rooms.register('booking', async (user, id) => {
      const booking = bookings.get(id);
      if (!booking) return false;
      return user.role === 'ADMIN' || [booking.customerId, booking.technicianId].includes(user.id);
    });
    rooms.register('ticket', async (user, id) => {
      const ticket = tickets.get(id);
      if (!ticket) return false;
      return user.role === 'ADMIN' || ticket.creatorId === user.id;
    });
  });

  afterEach(() => {
    sockets.splice(0).forEach((socket) => socket.disconnect());
  });

  afterAll(async () => {
    await a.app.close();
    await b.app.close();
  });

  const register = async () => {
    const res = await request(a.app.getHttpServer() as Server)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({
        fullName: 'Người Dùng Test',
        email: `rt-${unique()}@example.com`,
        password: 'Secret123',
      })
      .expect(201);
    const body = res.body as AuthResponse;
    return { id: body.user.id, token: body.accessToken };
  };

  /** A signed token for a role that cannot be created through the public API */
  const tokenFor = async (role: UserRole) => {
    const id = randomUUID();
    const token = await a.app.get(TokenService).signAccessToken({ id, role }, randomUUID());
    return { id, token };
  };

  const open = (
    replica: Replica,
    auth: Record<string, unknown>,
    transports: ('websocket' | 'polling')[] = ['websocket'],
  ) => {
    const socket = io(`${replica.url}${RealtimeNamespace}`, {
      auth,
      transports,
      reconnection: false,
      autoConnect: false,
      forceNew: true,
    });
    sockets.push(socket);
    return socket;
  };

  const nextEvent = <T = unknown>(socket: Socket, event: string) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No "${event}" event`)), TIMEOUT_MS);
      socket.once(event, (payload: T) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });

  const connect = async (replica: Replica, token: string) => {
    const socket = open(replica, { token });
    const ready = nextEvent<{ servedBy: string }>(socket, ServerEvent.READY);
    socket.connect();
    await expect(ready).resolves.toEqual({ servedBy: expect.any(String) });
    return socket;
  };

  /** Connects expecting a refusal and returns `error.data.code` */
  const refusalCode = async (replica: Replica, auth: Record<string, unknown>) => {
    const socket = open(replica, auth);
    const refused = nextEvent<Error & { data?: { code: string } }>(socket, 'connect_error');
    socket.connect();
    const error = await refused;
    expect(socket.connected).toBe(false);
    return error.data?.code;
  };

  const watch = (socket: Socket, event: string, payload: unknown) =>
    socket.timeout(TIMEOUT_MS).emitWithAck(event, payload) as Promise<WatchAck>;

  const record = (socket: Socket) => {
    const received: unknown[] = [];
    socket.onAny((_event: string, payload: unknown) => received.push(payload));
    return received;
  };

  /**
   * Proves a socket did NOT get something: Redis delivers in publish order, so once a marker sent
   * afterwards to the socket's own user room has arrived, anything earlier would have arrived too.
   */
  const flush = async (socket: Socket, userId: string) => {
    const marker = nextEvent(socket, ServerEvent.NOTIFICATION_CREATED);
    b.app.get(RealtimeService).emitToUser(userId, ServerEvent.NOTIFICATION_CREATED, { marker: 1 });
    await marker;
  };

  describe('handshake', () => {
    it.each([
      ['no token', {}],
      ['a token that is not a JWT', { token: 'not-a-jwt' }],
      ['a token that is not a string', { token: 12345 }],
    ])('refuses %s', async (_name, auth) => {
      await expect(refusalCode(a, auth)).resolves.toBe('UNAUTHENTICATED');
    });

    it('refuses an expired token', async () => {
      const claims = { sub: randomUUID(), role: 'CUSTOMER', sid: randomUUID() };
      const jwt = a.app.get(JwtService, { strict: false });

      await connect(a, await jwt.signAsync(claims, { expiresIn: 60 }));
      const expired = await jwt.signAsync(claims, { expiresIn: -60 });

      await expect(refusalCode(a, { token: expired })).resolves.toBe('UNAUTHENTICATED');
    });

    it('refuses a logged out session on every replica', async () => {
      const user = await register();
      await connect(b, user.token);

      await request(a.app.getHttpServer() as Server)
        .post(`${API}/auth/logout`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(204);

      await expect(refusalCode(a, { token: user.token })).resolves.toBe('UNAUTHENTICATED');
      await expect(refusalCode(b, { token: user.token })).resolves.toBe('UNAUTHENTICATED');
    });

    it('cuts a connection that repeats CONNECT before it is authenticated', async () => {
      const user = await register();
      const manager = new Manager(a.url, {
        transports: ['websocket'],
        reconnection: false,
        autoConnect: false,
      });
      await new Promise<void>((resolve, reject) =>
        manager.open((error) => (error ? reject(error) : resolve())),
      );
      const closed = new Promise<void>((resolve) => manager.once('close', () => resolve()));
      const connectPacket = `0${RealtimeNamespace},${JSON.stringify({ token: user.token })}`;

      for (let i = 0; i < 20; i++) manager.engine.write(connectPacket);

      await closed;
      const { namespace } = a.app.get(RealtimeGateway);
      // Let the pending token check finish: its socket must be dropped, not added
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(namespace.adapter.rooms.get(Room.user(user.id))).toBeUndefined();
    });

    it('keeps anonymous clients off the default namespace', async () => {
      const socket = io(a.url, { transports: ['websocket'], reconnection: false, forceNew: true });
      sockets.push(socket);

      await expect(nextEvent(socket, 'connect_error')).resolves.toBeInstanceOf(Error);
      expect(socket.connected).toBe(false);
    });

    it('does not offer HTTP long-polling', async () => {
      const user = await register();
      const socket = open(a, { token: user.token }, ['polling']);
      const refused = nextEvent(socket, 'connect_error');
      socket.connect();

      await expect(refused).resolves.toBeInstanceOf(Error);
    });
  });

  describe('user room', () => {
    it('delivers to every socket of that user and to nobody else', async () => {
      const alice = await register();
      const bob = await register();
      const aliceOnA = await connect(a, alice.token);
      const aliceOnB = await connect(b, alice.token);
      const bobSocket = await connect(a, bob.token);
      const bobReceived = record(bobSocket);
      const onA = nextEvent(aliceOnA, ServerEvent.NOTIFICATION_CREATED);
      const onB = nextEvent(aliceOnB, ServerEvent.NOTIFICATION_CREATED);

      a.app
        .get(RealtimeService)
        .emitToUser(alice.id, ServerEvent.NOTIFICATION_CREATED, { for: 'alice' });

      await expect(onA).resolves.toEqual({ for: 'alice' });
      await expect(onB).resolves.toEqual({ for: 'alice' });
      await flush(bobSocket, bob.id);
      expect(bobReceived).toEqual([{ marker: 1 }]);
    });
  });

  describe.each([
    {
      kind: 'booking' as const,
      event: ClientEvent.WATCH_BOOKING,
      key: 'bookingId',
      create: (ownerId: string) => {
        const id = randomUUID();
        bookings.set(id, { customerId: ownerId, technicianId: randomUUID() });
        return id;
      },
      emit: (service: RealtimeService, id: string) =>
        service.emitToBooking(id, ServerEvent.BOOKING_STATUS_CHANGED, { room: id }),
      eventName: ServerEvent.BOOKING_STATUS_CHANGED,
    },
    {
      kind: 'ticket' as const,
      event: ClientEvent.WATCH_TICKET,
      key: 'ticketId',
      create: (ownerId: string) => {
        const id = randomUUID();
        tickets.set(id, { creatorId: ownerId });
        return id;
      },
      emit: (service: RealtimeService, id: string) =>
        service.emitToTicket(id, ServerEvent.NOTIFICATION_CREATED, { room: id }),
      eventName: ServerEvent.NOTIFICATION_CREATED,
    },
  ])('$kind room', ({ event, key, create, emit, eventName }) => {
    it('lets the owner in, and events from another replica reach them', async () => {
      const owner = await register();
      const id = create(owner.id);
      const socket = await connect(a, owner.token);

      await expect(watch(socket, event, { [key]: id })).resolves.toEqual({ ok: true });
      const delivered = nextEvent(socket, eventName);
      emit(b.app.get(RealtimeService), id);

      await expect(delivered).resolves.toEqual({ room: id });
    });

    it('accepts an upper-case id and still delivers the events', async () => {
      const owner = await register();
      const id = create(owner.id);
      const socket = await connect(a, owner.token);

      await expect(watch(socket, event, { [key]: id.toUpperCase() })).resolves.toEqual({
        ok: true,
      });
      const delivered = nextEvent(socket, eventName);
      emit(b.app.get(RealtimeService), id);

      await expect(delivered).resolves.toEqual({ room: id });
    });

    it("hides another user's resource and sends them none of its events (IDOR)", async () => {
      const owner = await register();
      const intruder = await register();
      const id = create(owner.id);
      const socket = await connect(a, intruder.token);
      const received = record(socket);

      const foreign = await watch(socket, event, { [key]: id });
      const missing = await watch(socket, event, { [key]: randomUUID() });

      expect(foreign).toMatchObject({ ok: false, code: 'NOT_FOUND' });
      expect(missing).toEqual(foreign);
      emit(b.app.get(RealtimeService), id);
      await flush(socket, intruder.id);
      expect(received).toEqual([{ marker: 1 }]);
    });

    it('refuses even the owner while no checker is registered', async () => {
      const owner = await register();
      const socket = await connect(b, owner.token);

      await expect(watch(socket, event, { [key]: create(owner.id) })).resolves.toMatchObject({
        ok: false,
        code: 'NOT_FOUND',
      });
    });

    it('rejects extra fields and ids that are not UUIDs', async () => {
      const owner = await register();
      const id = create(owner.id);
      const socket = await connect(a, owner.token);

      for (const payload of [{ [key]: id, role: 'ADMIN' }, { [key]: 'abc' }, id, null]) {
        await expect(watch(socket, event, payload)).resolves.toMatchObject({
          ok: false,
          code: 'VALIDATION_FAILED',
        });
      }
    });
  });

  it('lets in the assigned technician only', async () => {
    const assigned = await tokenFor('TECHNICIAN');
    const other = await tokenFor('TECHNICIAN');
    const bookingId = randomUUID();
    bookings.set(bookingId, { customerId: randomUUID(), technicianId: assigned.id });

    const otherSocket = await connect(a, other.token);
    await expect(
      watch(otherSocket, ClientEvent.WATCH_BOOKING, { bookingId }),
    ).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND' });

    const assignedSocket = await connect(a, assigned.token);
    await expect(watch(assignedSocket, ClientEvent.WATCH_BOOKING, { bookingId })).resolves.toEqual({
      ok: true,
    });
  });

  describe('realtime.ping', () => {
    const pause = () => new Promise((resolve) => setTimeout(resolve, 300));

    it("reaches the caller's sockets on other replicas and nobody else", async () => {
      const user = await register();
      const bystander = await register();
      const onA = await connect(a, user.token);
      const onB = await connect(b, user.token);
      const other = await connect(a, bystander.token);
      const otherReceived = record(other);
      const pong = nextEvent<{ servedBy: string }>(onA, ServerEvent.PONG);

      onB.emit(ClientEvent.PING);

      await expect(pong).resolves.toEqual({ servedBy: expect.any(String) });
      await flush(other, bystander.id);
      expect(otherReceived).toEqual([{ marker: 1 }]);
    });

    it('answers one ping per user per second across replicas', async () => {
      const user = await register();
      const onA = await connect(a, user.token);
      const onB = await connect(b, user.token);
      const received = record(onA);
      const first = nextEvent(onA, ServerEvent.PONG);

      onA.emit(ClientEvent.PING);
      await first;
      onA.emit(ClientEvent.PING);
      onB.emit(ClientEvent.PING);
      await pause();

      expect(received).toHaveLength(1);
    });
  });

  it('shuts down with a client still connected, and ignores a late emit', async () => {
    const replica = await startReplica();
    const user = await register();
    const socket = await connect(replica, user.token);
    const dropped = nextEvent(socket, 'disconnect');
    const service = replica.app.get(RealtimeService);

    await replica.app.close();

    await dropped;
    service.emitToUser(user.id, ServerEvent.NOTIFICATION_CREATED, {});
    // A rejected publish would surface here and fail the test
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
});
