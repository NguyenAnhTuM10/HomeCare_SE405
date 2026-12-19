import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  AuthResponse,
  ClientEvent,
  RealtimeNamespace,
  ServerEvent,
  SupportMessage,
  SupportMessagePage,
  SupportTicket,
  SupportTicketPage,
  UserRole,
  WatchAck,
} from '@homecare/shared';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';
import { SupportBotSwitch, SupportTicketService } from '../src/modules/support';

const API = '/api/v1';
const HOUR_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 5000;
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

interface Actor {
  id: string;
  role: UserRole;
  token: string;
}

describe('Support tickets (e2e)', () => {
  let app: NestExpressApplication;
  let url: string;
  let prisma: PrismaService;
  let service: SupportTicketService;
  let serviceId: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${((app.getHttpServer() as Server).address() as AddressInfo).port}`;
    prisma = app.get(PrismaService);
    service = app.get(SupportTicketService);

    const catalogService = await prisma.service.create({
      data: {
        code: `SUP-${unique()}`,
        domain: 'REPAIR',
        title: 'Sửa máy giặt',
        description: 'Dịch vụ cho test hỗ trợ',
        basePrice: 200_000,
        durationMin: 60,
      },
    });
    serviceId = catalogService.id;
  });

  afterEach(() => {
    sockets.splice(0).forEach((socket) => socket.disconnect());
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer() as Server);

  const signed = (id: string, role: UserRole) =>
    app.get(TokenService).signAccessToken({ id, role }, randomUUID());

  const customer = async (): Promise<Actor> => {
    const res = await http()
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({
        fullName: 'Khách Test',
        email: `support-${unique()}@example.com`,
        password: 'Secret123',
      })
      .expect(201);
    const body = res.body as AuthResponse;
    return { id: body.user.id, role: 'CUSTOMER', token: body.accessToken };
  };

  const withRole = async (role: UserRole): Promise<Actor> => {
    const id = randomUUID();
    return { id, role, token: await signed(id, role) };
  };

  const booking = async (customerId: string) => {
    const start = new Date(Date.now() + 2 * HOUR_MS);
    const row = await prisma.booking.create({
      data: {
        code: `HC-${unique()}`,
        customerId,
        serviceId,
        addressSnapshot: { line: '1 Đường Test' },
        lat: 10.77,
        lng: 106.7,
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + HOUR_MS),
        status: 'PENDING_DISPATCH',
        paymentMethod: 'CASH',
        paymentStatus: 'UNPAID',
        subtotal: 200_000,
        total: 200_000,
      },
    });
    return row.id;
  };

  const as = (actor: Actor) => ({
    get: (path: string) =>
      http().get(`${API}${path}`).set('Authorization', `Bearer ${actor.token}`),
    post: (path: string, body?: object) =>
      http().post(`${API}${path}`).set('Authorization', `Bearer ${actor.token}`).send(body),
  });

  const open = async (actor: Actor, body: object = { message: 'Tôi cần hỗ trợ' }) =>
    (await as(actor).post('/support/tickets', body).expect(201)).body as SupportTicket;

  const sendOk = async (actor: Actor, ticketId: string, body: string) =>
    (await as(actor).post(`/support/tickets/${ticketId}/messages`, { body }).expect(201))
      .body as SupportMessage;

  const messages = async (actor: Actor, ticketId: string, query = '') =>
    (await as(actor).get(`/support/tickets/${ticketId}/messages${query}`).expect(200))
      .body as SupportMessagePage;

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

  const watch = (socket: Socket, ticketId: string) =>
    socket
      .timeout(TIMEOUT_MS)
      .emitWithAck(ClientEvent.WATCH_TICKET, { ticketId }) as Promise<WatchAck>;

  const nextEvent = <T = unknown>(socket: Socket, event: string) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No "${event}" event`)), TIMEOUT_MS);
      socket.once(event, (payload: T) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });

  const outboxTypes = async (ticketId: string) =>
    (
      await prisma.outboxEvent.findMany({
        where: { aggregateId: ticketId },
        orderBy: { createdAt: 'asc' },
      })
    ).map((e) => e.type);

  describe('without a bot', () => {
    it('opens a ticket in the staff queue with its first message, history, audit and outbox', async () => {
      const c = await customer();
      const ticket = await open(c, { message: '  Thợ chưa tới  ' });

      expect(ticket).toMatchObject({
        customerId: c.id,
        bookingId: null,
        status: 'WAITING_STAFF',
        handoffReason: 'NO_BOT',
        assigneeId: null,
        resolvedAt: null,
      });
      const page = await messages(c, ticket.id);
      expect(page.items).toHaveLength(1);
      expect(page.items[0]).toMatchObject({ senderKind: 'CUSTOMER', body: 'Thợ chưa tới' });

      const history = await prisma.supportTicketHistory.findMany({
        where: { ticketId: ticket.id },
      });
      expect(history).toEqual([
        expect.objectContaining({ fromStatus: null, toStatus: 'WAITING_STAFF', reason: 'NO_BOT' }),
      ]);
      const audit = await prisma.auditLog.findMany({ where: { entityId: ticket.id } });
      expect(audit.map((a) => a.action)).toEqual(['support.ticket_opened']);
      expect(await outboxTypes(ticket.id)).toEqual([
        'support.ticket_status_changed',
        'support.message_created',
      ]);
    });

    it('links the ticket to one of the customer’s bookings, not to anyone else’s', async () => {
      const [c, other] = await Promise.all([customer(), customer()]);
      const own = await booking(c.id);
      const theirs = await booking(other.id);

      expect((await open(c, { bookingId: own, message: 'Đổi giờ được không?' })).bookingId).toBe(
        own,
      );
      for (const bookingId of [theirs, randomUUID()]) {
        const res = await as(c)
          .post('/support/tickets', { bookingId, message: 'Xin chào' })
          .expect(404);
        expect(res.body.code).toBe('NOT_FOUND');
      }
    });

    it('validates the body strictly', async () => {
      const c = await customer();
      for (const body of [
        { message: '   ' },
        { message: 'a'.repeat(2001) },
        { message: 'Hi', status: 'RESOLVED' },
      ]) {
        const res = await as(c).post('/support/tickets', body).expect(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
    });

    it('refuses technicians everywhere and staff opening or handing off tickets (wrong role)', async () => {
      const [c, t, a] = await Promise.all([customer(), withRole('TECHNICIAN'), withRole('ADMIN')]);
      const ticket = await open(c);

      const technicianCalls = await Promise.all([
        as(t).get('/support/tickets'),
        as(t).post('/support/tickets', { message: 'Xin chào' }),
        as(t).get(`/support/tickets/${ticket.id}`),
        as(t).get(`/support/tickets/${ticket.id}/messages`),
        as(t).post(`/support/tickets/${ticket.id}/messages`, { body: 'Xin chào' }),
        as(t).post(`/support/tickets/${ticket.id}/resolve`),
      ]);
      for (const res of technicianCalls)
        expect([res.status, res.body.code]).toEqual([403, 'FORBIDDEN']);

      for (const res of await Promise.all([
        as(a).post('/support/tickets', { message: 'Xin chào' }),
        as(a).post(`/support/tickets/${ticket.id}/handoff`),
      ])) {
        expect([res.status, res.body.code]).toEqual([403, 'FORBIDDEN']);
      }
      await http().get(`${API}/support/tickets`).expect(401);
    });

    it('answers NOT_FOUND to another customer on every route (IDOR)', async () => {
      const [c, other] = await Promise.all([customer(), customer()]);
      const ticket = await open(c);
      const messageId = (await messages(c, ticket.id)).items[0].id;

      const responses = await Promise.all([
        as(other).get(`/support/tickets/${ticket.id}`),
        as(other).get(`/support/tickets/${ticket.id}/messages`),
        as(other).post(`/support/tickets/${ticket.id}/messages`, { body: 'Xin chào' }),
        as(other).post(`/support/tickets/${ticket.id}/handoff`),
        as(other).post(`/support/tickets/${ticket.id}/resolve`),
        as(other).get(`/support/tickets?before=${ticket.id}`),
        as(c).get(`/support/tickets/${randomUUID()}`),
      ]);
      for (const res of responses) expect([res.status, res.body.code]).toEqual([404, 'NOT_FOUND']);

      const page = (await as(other).get('/support/tickets').expect(200)).body as SupportTicketPage;
      expect(page.items.map((t) => t.id)).not.toContain(ticket.id);
      expect((await messages(c, ticket.id, `?before=${messageId}`)).items).toEqual([]);
      expect(
        (
          await as(c)
            .get(`/support/tickets/${ticket.id}/messages?before=${randomUUID()}`)
            .expect(404)
        ).body.code,
      ).toBe('NOT_FOUND');
    });

    it('lets staff take a ticket from the queue and talk with the customer live', async () => {
      const [c, a] = await Promise.all([customer(), withRole('ADMIN')]);
      const ticket = await open(c);

      const queue = (await as(a).get('/support/tickets?status=WAITING_STAFF&limit=50').expect(200))
        .body as SupportTicketPage;
      expect(queue.items.map((t) => t.id)).toContain(ticket.id);

      const customerSocket = await connect(c);
      expect(await watch(customerSocket, ticket.id)).toEqual({ ok: true });
      const gotMessage = nextEvent<SupportMessage>(
        customerSocket,
        ServerEvent.SUPPORT_MESSAGE_CREATED,
      );
      const gotTicket = nextEvent<SupportTicket>(
        customerSocket,
        ServerEvent.SUPPORT_TICKET_UPDATED,
      );

      const reply = await sendOk(a, ticket.id, 'Chào anh, em kiểm tra ngay');
      expect(reply).toMatchObject({ ticketId: ticket.id, senderKind: 'STAFF' });
      expect(reply).not.toHaveProperty('senderId');
      expect(await gotMessage).toEqual(reply);
      // The customer is in the room: no staff identity there
      expect(await gotTicket).toMatchObject({
        id: ticket.id,
        status: 'IN_PROGRESS',
        assigneeId: null,
      });
      expect((await as(a).get(`/support/tickets/${ticket.id}`).expect(200)).body.assigneeId).toBe(
        a.id,
      );

      const staffSocket = await connect(a);
      expect(await watch(staffSocket, ticket.id)).toEqual({ ok: true });
      const staffGot = nextEvent<SupportMessage>(staffSocket, ServerEvent.SUPPORT_MESSAGE_CREATED);
      const answer = await sendOk(c, ticket.id, 'Cảm ơn em');
      expect(await staffGot).toEqual(answer);

      const page = await messages(a, ticket.id);
      expect(page.items.map((m) => m.senderKind)).toEqual(['CUSTOMER', 'STAFF', 'CUSTOMER']);
      const history = await prisma.supportTicketHistory.findMany({
        where: { ticketId: ticket.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(history.map((h) => [h.fromStatus, h.toStatus, h.actorKind])).toEqual([
        [null, 'WAITING_STAFF', 'CUSTOMER'],
        ['WAITING_STAFF', 'IN_PROGRESS', 'STAFF'],
      ]);
    });

    it('keeps other customers out of the ticket room', async () => {
      const [c, other, t] = await Promise.all([customer(), customer(), withRole('TECHNICIAN')]);
      const ticket = await open(c);
      for (const outsider of [other, t]) {
        const ack = await watch(await connect(outsider), ticket.id);
        expect(ack).toMatchObject({ ok: false, code: 'NOT_FOUND' });
      }
    });

    it('closes the ticket and then refuses new messages', async () => {
      const [c, a] = await Promise.all([customer(), withRole('ADMIN')]);
      const ticket = await open(c);

      const resolved = (await as(c).post(`/support/tickets/${ticket.id}/resolve`).expect(200))
        .body as SupportTicket;
      expect(resolved.status).toBe('RESOLVED');
      expect(resolved.resolvedAt).not.toBeNull();

      for (const res of await Promise.all([
        as(c).post(`/support/tickets/${ticket.id}/messages`, { body: 'Còn nữa' }),
        as(a).post(`/support/tickets/${ticket.id}/messages`, { body: 'Còn nữa' }),
        as(c).post(`/support/tickets/${ticket.id}/handoff`),
      ])) {
        expect([res.status, res.body.code]).toEqual([409, 'SUPPORT_TICKET_RESOLVED']);
      }
      const again = (await as(a).post(`/support/tickets/${ticket.id}/resolve`).expect(200))
        .body as SupportTicket;
      expect(again).toEqual(resolved);
      expect(
        (await prisma.auditLog.findMany({ where: { entityId: ticket.id } })).map((x) => x.action),
      ).toEqual(['support.ticket_opened', 'support.ticket_resolved']);
    });

    it('pages tickets and messages with stable cursors', async () => {
      const c = await customer();
      const first = await open(c);
      const second = await open(c);
      await sendOk(c, first.id, 'Tin 2');
      await sendOk(c, first.id, 'Tin 3');

      const page1 = (await as(c).get('/support/tickets?limit=1').expect(200))
        .body as SupportTicketPage;
      expect(page1.items.map((t) => t.id)).toEqual([first.id]);
      const page2 = (
        await as(c).get(`/support/tickets?limit=1&before=${page1.nextCursor}`).expect(200)
      ).body as SupportTicketPage;
      expect(page2).toEqual({
        items: [expect.objectContaining({ id: second.id })],
        nextCursor: null,
      });

      const m1 = await messages(c, first.id, '?limit=2');
      expect(m1.items.map((m) => m.body)).toEqual(['Tin 3', 'Tin 2']);
      const m2 = await messages(c, first.id, `?limit=2&before=${m1.nextCursor}`);
      expect(m2).toEqual({
        items: [expect.objectContaining({ body: 'Tôi cần hỗ trợ' })],
        nextCursor: null,
      });
    });
  });

  describe('with a bot (HC-95 contract)', () => {
    beforeAll(() => app.get(SupportBotSwitch).enable());

    it('starts with the bot, answers each customer message once, and stops after handoff', async () => {
      const c = await customer();
      const ticket = await open(c);
      expect(ticket).toMatchObject({ status: 'BOT', handoffReason: null });
      const question = (await messages(c, ticket.id)).items[0];

      const socket = await connect(c);
      await watch(socket, ticket.id);
      const live = nextEvent<SupportMessage>(socket, ServerEvent.SUPPORT_MESSAGE_CREATED);
      const input = { ticketId: ticket.id, replyToMessageId: question.id, body: 'Bot trả lời' };
      const answer = await service.postBotMessage(input);
      expect(answer).toMatchObject({ senderKind: 'BOT', body: 'Bot trả lời' });
      expect(await live).toEqual(answer);
      expect(await service.postBotMessage({ ...input, body: 'Lần gửi lại' })).toEqual(answer);

      const context = await service.getBotContext(ticket.id);
      expect(context?.messages.map((m) => m.senderKind)).toEqual(['CUSTOMER', 'BOT']);

      const handed = await service.handoffToStaff({ ticketId: ticket.id, reason: 'MONEY' });
      expect(handed).toMatchObject({ status: 'WAITING_STAFF', handoffReason: 'MONEY' });
      expect(await service.handoffToStaff({ ticketId: ticket.id, reason: 'SAFETY' })).toEqual(
        handed,
      );

      const later = await sendOk(c, ticket.id, 'Hoàn tiền cho tôi');
      expect(
        await service.postBotMessage({
          ticketId: ticket.id,
          replyToMessageId: later.id,
          body: 'x',
        }),
      ).toBeNull();
      expect((await messages(c, ticket.id)).items).toHaveLength(3);

      const created = await prisma.outboxEvent.findMany({
        where: { aggregateId: ticket.id, type: 'support.message_created' },
        orderBy: { createdAt: 'asc' },
      });
      expect(created.map((e) => (e.payload as { senderKind: string }).senderKind)).toEqual([
        'CUSTOMER',
        'BOT',
        'CUSTOMER',
      ]);
      expect(created[2].payload).toMatchObject({ ticketStatus: 'WAITING_STAFF', customerId: c.id });
      expect(await service.getBotContext(randomUUID())).toBeNull();
    });

    it('lets the customer ask for a person, once', async () => {
      const c = await customer();
      const ticket = await open(c);
      const handed = (await as(c).post(`/support/tickets/${ticket.id}/handoff`).expect(200))
        .body as SupportTicket;
      expect(handed).toMatchObject({ status: 'WAITING_STAFF', handoffReason: 'CUSTOMER_REQUEST' });
      expect((await as(c).post(`/support/tickets/${ticket.id}/handoff`).expect(200)).body).toEqual(
        handed,
      );
      expect(await prisma.supportTicketHistory.count({ where: { ticketId: ticket.id } })).toBe(2);
    });

    it('lets staff take over from the bot', async () => {
      const [c, a] = await Promise.all([customer(), withRole('ADMIN')]);
      const ticket = await open(c);
      await sendOk(a, ticket.id, 'Em là nhân viên hỗ trợ');
      expect((await as(c).get(`/support/tickets/${ticket.id}`).expect(200)).body).toMatchObject({
        status: 'IN_PROGRESS',
        handoffReason: 'STAFF_TAKEOVER',
        assigneeId: null,
      });
      expect((await as(a).get(`/support/tickets/${ticket.id}`).expect(200)).body.assigneeId).toBe(
        a.id,
      );
    });

    it('only answers customer messages of the same ticket', async () => {
      const [c, a] = await Promise.all([customer(), withRole('ADMIN')]);
      const ticket = await open(c);
      const other = await open(c);
      const foreign = (await messages(c, other.id)).items[0];
      const staff = await sendOk(a, other.id, 'Nhân viên');

      for (const message of [foreign, staff]) {
        await expect(
          service.postBotMessage({ ticketId: ticket.id, replyToMessageId: message.id, body: 'x' }),
        ).rejects.toMatchObject({ status: 404 });
      }
      expect((await messages(c, ticket.id)).items).toHaveLength(1);
    });

    it('opens a ticket straight in the staff queue for the bot’s handoff tool', async () => {
      const c = await customer();
      const ticket = await service.create(
        c.id,
        { message: 'Thợ làm hỏng đồ, tôi muốn được bồi thường' },
        { handoffReason: 'MONEY' },
      );
      expect(ticket).toMatchObject({ status: 'WAITING_STAFF', handoffReason: 'MONEY' });
      const history = await prisma.supportTicketHistory.findMany({
        where: { ticketId: ticket.id },
      });
      expect(history).toEqual([
        expect.objectContaining({ toStatus: 'WAITING_STAFF', actorKind: 'BOT', reason: 'MONEY' }),
      ]);
      expect((await messages(c, ticket.id)).items[0].senderKind).toBe('CUSTOMER');
    });
  });
});
