import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  AuthResponse,
  ChatMessage,
  ChatMessagePage,
  ChatReadEvent,
  RealtimeNamespace,
  ServerEvent,
  UserRole,
} from '@homecare/shared';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { BookingTransitionService } from '../src/modules/booking';
import { TokenService } from '../src/modules/identity';
import { ChatService } from '../src/modules/support';

const API = '/api/v1';
const HOUR_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 5000;
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

interface Actor {
  id: string;
  token: string;
}

describe('Booking chat (e2e)', () => {
  let app: NestExpressApplication;
  let url: string;
  let prisma: PrismaService;
  let serviceId: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${((app.getHttpServer() as Server).address() as AddressInfo).port}`;
    prisma = app.get(PrismaService);

    const service = await prisma.service.create({
      data: {
        code: `CHAT-${unique()}`,
        domain: 'REPAIR',
        title: 'Sửa máy giặt',
        description: 'Dịch vụ cho test chat',
        basePrice: 200_000,
        durationMin: 60,
      },
    });
    serviceId = service.id;
  });

  afterEach(() => {
    sockets.splice(0).forEach((socket) => socket.disconnect());
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer() as Server);

  const customer = async (): Promise<Actor> => {
    const res = await http()
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({
        fullName: 'Khách Test',
        email: `chat-${unique()}@example.com`,
        password: 'Secret123',
      })
      .expect(201);
    const body = res.body as AuthResponse;
    return { id: body.user.id, token: body.accessToken };
  };

  const signed = (id: string, role: UserRole) =>
    app.get(TokenService).signAccessToken({ id, role }, randomUUID());

  const technician = async (): Promise<Actor> => {
    const user = await prisma.user.create({
      data: {
        fullName: 'Thợ Test',
        technicianCode: `TECH-${unique()}`,
        passwordHash: 'not-used',
        role: 'TECHNICIAN',
        technicianProfile: { create: { skills: ['REPAIR'] } },
      },
    });
    return { id: user.id, token: await signed(user.id, 'TECHNICIAN') };
  };

  const admin = async (): Promise<Actor> => {
    const id = randomUUID();
    return { id, token: await signed(id, 'ADMIN') };
  };

  /** Where each status was reached from, for the history row real transitions always write */
  const reachedFrom = {
    ASSIGNED: 'PENDING_DISPATCH',
    COMPLETED: 'WORK_DONE',
    CANCELLED: 'ASSIGNED',
  } as const;

  /**
   * Written straight to the database: the booking API (HC-33) is not merged yet. Keeps what real
   * bookings always have in that status: history row, PAID when completed, reason code when cancelled.
   */
  const booking = async (
    customerId: string,
    technicianId: string | null,
    status: 'PENDING_DISPATCH' | 'ASSIGNED' | 'COMPLETED' | 'CANCELLED' = 'ASSIGNED',
    endedHoursAgo = 0,
  ) => {
    const start = new Date(Date.now() + 2 * HOUR_MS);
    const row = await prisma.booking.create({
      data: {
        code: `HC-${unique()}`,
        customerId,
        technicianId,
        serviceId,
        addressSnapshot: { line: '1 Đường Test' },
        lat: 10.77,
        lng: 106.7,
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + HOUR_MS),
        status,
        paymentMethod: 'CASH',
        paymentStatus: status === 'COMPLETED' ? 'PAID' : 'UNPAID',
        cancelReasonCode: status === 'CANCELLED' ? 'CUSTOMER_CHANGED_MIND' : null,
        subtotal: 200_000,
        total: 200_000,
      },
    });
    if (status !== 'PENDING_DISPATCH') {
      await prisma.bookingStatusHistory.create({
        data: {
          bookingId: row.id,
          from: reachedFrom[status],
          to: status,
          actorRole: 'SYSTEM',
          createdAt: new Date(Date.now() - endedHoursAgo * HOUR_MS),
        },
      });
    }
    return row.id;
  };

  /** A booking with its customer and technician, in an open chat */
  const scenario = async () => {
    const [c, t] = await Promise.all([customer(), technician()]);
    return { customer: c, technician: t, bookingId: await booking(c.id, t.id) };
  };

  const send = (actor: Actor, bookingId: string, body: unknown) =>
    http()
      .post(`${API}/chats/${bookingId}/messages`)
      .set('Authorization', `Bearer ${actor.token}`)
      .send(body as object);

  const sendOk = async (actor: Actor, bookingId: string, body: string) =>
    (await send(actor, bookingId, { body }).expect(201)).body as ChatMessage;

  const list = (actor: Actor, bookingId: string, query: Record<string, string | number> = {}) =>
    http()
      .get(`${API}/chats/${bookingId}/messages`)
      .query(query)
      .set('Authorization', `Bearer ${actor.token}`);

  const summary = (actor: Actor, bookingId: string) =>
    http().get(`${API}/chats/${bookingId}`).set('Authorization', `Bearer ${actor.token}`);

  const markRead = (actor: Actor, bookingId: string, upToMessageId: string) =>
    http()
      .post(`${API}/chats/${bookingId}/read`)
      .set('Authorization', `Bearer ${actor.token}`)
      .send({ upToMessageId });

  const connect = async (actor: Actor) => {
    const socket = io(`${url}${RealtimeNamespace}`, {
      auth: { token: actor.token },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    sockets.push(socket);
    await nextEvent(socket, ServerEvent.READY);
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

  it('refuses a request without a token', async () => {
    const res = await http().get(`${API}/chats/${randomUUID()}`).expect(401);
    expect(res.body.code).toBe('UNAUTHENTICATED');
  });

  it('answers NOT_FOUND on every route to anyone outside the chat (IDOR)', async () => {
    const { customer: c, bookingId } = await scenario();
    const messageId = (await sendOk(c, bookingId, 'Chào anh')).id;
    const outsiders = [await customer(), await technician(), await admin()];

    for (const outsider of outsiders) {
      const responses = await Promise.all([
        summary(outsider, bookingId),
        list(outsider, bookingId),
        send(outsider, bookingId, { body: 'Xin chào' }),
        markRead(outsider, bookingId, messageId),
      ]);
      for (const res of responses) {
        expect([res.status, res.body.code]).toEqual([404, 'NOT_FOUND']);
      }
    }
  });

  it('has no chat before a technician is assigned, nor for a booking that does not exist', async () => {
    const c = await customer();
    const unassigned = await booking(c.id, null, 'PENDING_DISPATCH');

    for (const bookingId of [unassigned, randomUUID()]) {
      const res = await summary(c, bookingId).expect(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
  });

  it('lets the customer and the technician talk and counts unread messages', async () => {
    const { customer: c, technician: t, bookingId } = await scenario();

    const sent = await sendOk(c, bookingId, '  Anh đến lúc mấy giờ?  ');
    expect(sent).toMatchObject({ bookingId, senderRole: 'CUSTOMER', body: 'Anh đến lúc mấy giờ?' });

    const page = (await list(t, bookingId).expect(200)).body as ChatMessagePage;
    expect(page).toEqual({ items: [sent], nextCursor: null });
    expect((await summary(t, bookingId).expect(200)).body).toEqual({
      bookingId,
      mode: 'OPEN',
      unreadCount: 1,
    });
    expect((await summary(c, bookingId).expect(200)).body.unreadCount).toBe(0);
  });

  it('hides phone numbers everywhere and counts the violation', async () => {
    const { customer: c, technician: t, bookingId } = await scenario();
    const technicianSocket = await connect(t);
    const chats = app.get(ChatService);
    const before = await chats.getContactViolationCount(c.id);

    const received = nextEvent<ChatMessage>(technicianSocket, ServerEvent.CHAT_MESSAGE_CREATED);
    const sent = await sendOk(c, bookingId, 'Gọi em 0912.345.678 hoặc zalo.me/em nhé');

    const expected = 'Gọi em [đã ẩn số điện thoại] hoặc [đã ẩn liên kết] nhé';
    expect(sent).toMatchObject({ body: expected, masked: true });
    expect((await received).body).toBe(expected);
    const row = await prisma.chatMessage.findUniqueOrThrow({ where: { id: sent.id } });
    expect(row.body).toBe(expected);
    expect(row.maskedKinds.sort()).toEqual(['LINK', 'PHONE']);
    expect(await chats.getContactViolationCount(c.id)).toBe(before + 1);
  });

  it('marks the other side’s messages read up to the given one and tells the sender', async () => {
    const { customer: c, technician: t, bookingId } = await scenario();
    const first = await sendOk(t, bookingId, 'Em đang tới');
    const second = await sendOk(t, bookingId, 'Còn 10 phút');
    const own = await sendOk(c, bookingId, 'Ok anh');
    const technicianSocket = await connect(t);

    const receipt = nextEvent<ChatReadEvent>(technicianSocket, ServerEvent.CHAT_READ);
    const res = await markRead(c, bookingId, first.id).expect(200);

    expect(res.body).toEqual({ unreadCount: 1 });
    expect(await receipt).toEqual({
      bookingId,
      readerRole: 'CUSTOMER',
      upToMessageId: first.id,
      readAt: expect.any(String),
    });
    const readAt = async (id: string) =>
      (await prisma.chatMessage.findUniqueOrThrow({ where: { id } })).readAt;
    expect(await readAt(first.id)).not.toBeNull();
    expect(await readAt(second.id)).toBeNull();
    expect(await readAt(own.id)).toBeNull();
  });

  it('delivers new messages to both sides and to nobody else', async () => {
    const { customer: c, technician: t, bookingId } = await scenario();
    const [customerSocket, technicianSocket, outsiderSocket] = await Promise.all([
      connect(c),
      connect(t),
      connect(await customer()),
    ]);
    let outsiderGotIt = false;
    outsiderSocket.on(ServerEvent.CHAT_MESSAGE_CREATED, () => (outsiderGotIt = true));

    const toTechnician = nextEvent<ChatMessage>(technicianSocket, ServerEvent.CHAT_MESSAGE_CREATED);
    const toCustomer = nextEvent<ChatMessage>(customerSocket, ServerEvent.CHAT_MESSAGE_CREATED);
    const sent = await sendOk(c, bookingId, 'Nhà em ở tầng 3');

    await expect(toTechnician).resolves.toEqual(sent);
    await expect(toCustomer).resolves.toEqual(sent);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(outsiderGotIt).toBe(false);
  });

  it('stays open for 24 hours after completion, then becomes read-only', async () => {
    const [c, t] = await Promise.all([customer(), technician()]);
    const recent = await booking(c.id, t.id, 'COMPLETED', 23);
    const old = await booking(c.id, t.id, 'COMPLETED', 25);

    await sendOk(t, recent, 'Cảm ơn anh');
    expect((await summary(c, old).expect(200)).body.mode).toBe('READ_ONLY');
    const res = await send(c, old, { body: 'Cho em hỏi thêm' }).expect(409);
    expect(res.body.code).toBe('CHAT_READ_ONLY');
  });

  it('makes a cancelled booking’s chat read-only at once', async () => {
    const [c, t] = await Promise.all([customer(), technician()]);
    const cancelled = await booking(c.id, t.id, 'CANCELLED');

    await list(t, cancelled).expect(200);
    const res = await send(t, cancelled, { body: 'Em hủy rồi ạ' }).expect(409);
    expect(res.body.code).toBe('CHAT_READ_ONLY');
  });

  it('hides the chat from the technician 7 days after the end, not from the customer', async () => {
    const [c, t] = await Promise.all([customer(), technician()]);
    const bookingId = await booking(c.id, t.id, 'COMPLETED', 7 * 24 + 1);

    const res = await list(t, bookingId).expect(404);
    expect(res.body.code).toBe('NOT_FOUND');
    await list(c, bookingId).expect(200);
  });

  /** The technician drops the job: the booking goes back to dispatch without a technician (HC-18) */
  const dropJob = (bookingId: string, technicianId: string) =>
    app
      .get(BookingTransitionService)
      .transition(
        bookingId,
        'PENDING_DISPATCH',
        { kind: 'TECHNICIAN', id: technicianId },
        { reason: 'Bận việc đột xuất' },
      );

  it('starts a new chat when the technician changes', async () => {
    const { customer: c, technician: oldTechnician, bookingId } = await scenario();
    await sendOk(c, bookingId, 'Tin cho thợ cũ');

    await dropJob(bookingId, oldTechnician.id);
    for (const actor of [c, oldTechnician]) {
      expect((await list(actor, bookingId).expect(404)).body.code).toBe('NOT_FOUND');
    }

    const newTechnician = await technician();
    await app
      .get(BookingTransitionService)
      .transition(
        bookingId,
        'ASSIGNED',
        { kind: 'TECHNICIAN', id: newTechnician.id },
        { technicianId: newTechnician.id, dispatchSuspended: false },
      );

    expect((await list(oldTechnician, bookingId).expect(404)).body.code).toBe('NOT_FOUND');
    expect((await list(newTechnician, bookingId).expect(200)).body.items).toEqual([]);
    expect((await list(c, bookingId).expect(200)).body.items).toEqual([]);
  });

  it('has no chat once a booking is cancelled after its technician dropped out', async () => {
    const { customer: c, technician: t, bookingId } = await scenario();
    await sendOk(c, bookingId, 'Anh đến chưa?');

    await dropJob(bookingId, t.id);
    await app
      .get(BookingTransitionService)
      .transition(
        bookingId,
        'CANCELLED',
        { kind: 'SYSTEM' },
        { cancelReasonCode: 'NO_TECHNICIAN' },
      );

    for (const actor of [c, t]) {
      expect((await list(actor, bookingId).expect(404)).body.code).toBe('NOT_FOUND');
    }
  });

  it.each([
    ['an empty message', { body: '   ' }],
    ['a message over 1000 characters', { body: 'a'.repeat(1001) }],
    ['an unknown field', { body: 'Xin chào', senderRole: 'TECHNICIAN' }],
  ])('rejects %s', async (_case, body) => {
    const { customer: c, bookingId } = await scenario();

    const res = await send(c, bookingId, body).expect(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('rejects a malformed booking id or query', async () => {
    const { customer: c, bookingId } = await scenario();

    expect((await summary(c, 'not-a-uuid').expect(400)).body.code).toBe('VALIDATION_FAILED');
    expect((await list(c, bookingId, { limit: 101 }).expect(400)).body.code).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('pages through the history without gaps or repeats', async () => {
    const { customer: c, technician: t, bookingId } = await scenario();
    const sent: string[] = [];
    for (let i = 1; i <= 5; i++) sent.push((await sendOk(i % 2 ? c : t, bookingId, `Tin ${i}`)).id);

    const seen: string[] = [];
    let before: string | null = null;
    do {
      const page: ChatMessagePage = (
        await list(c, bookingId, before ? { limit: 2, before } : { limit: 2 }).expect(200)
      ).body;
      seen.push(...page.items.map((message) => message.id));
      before = page.nextCursor;
    } while (before);

    expect(seen).toEqual([...sent].reverse());
  });

  it('refuses a cursor or read marker from another chat', async () => {
    const first = await scenario();
    const second = await scenario();
    const foreign = (await sendOk(second.customer, second.bookingId, 'Chat khác')).id;

    expect(
      (await list(first.customer, first.bookingId, { before: foreign }).expect(404)).body.code,
    ).toBe('NOT_FOUND');
    expect((await markRead(first.customer, first.bookingId, foreign).expect(404)).body.code).toBe(
      'NOT_FOUND',
    );
  });
});
