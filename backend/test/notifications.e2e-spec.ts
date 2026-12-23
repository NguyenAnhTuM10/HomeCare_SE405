// E2E worker thông báo, gồm phát lại sự kiện ghi nhận tiền mặt HC-105.
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AuthResponse,
  BookingStatus,
  bookingStatusChangedSchema,
  NotificationPage,
  NotificationView,
  RealtimeNamespace,
  ServerEvent,
} from '@homecare/shared';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { OutboxRelay } from '../src/common/outbox/outbox.relay';
import { OutboxService } from '../src/common/outbox/outbox.service';
import { PrismaService } from '../src/common/prisma/prisma.service';
import type { Prisma } from '../src/generated/prisma/client';
import { MailService, type OutgoingMail } from '../src/infra/mail';
import { DispatchHandler } from '../src/modules/dispatch';
import { PasswordService } from '../src/modules/identity/password.service';
import { NotificationsService } from '../src/modules/notifications';
import {
  ExpoPushClient,
  type PushMessage,
  type PushTicket,
} from '../src/modules/notifications/client/expo-push.client';
import { NotificationDispatcher } from '../src/modules/notifications/processor/notification.dispatcher';
import { NotificationRepository } from '../src/modules/notifications/repository/notification.repository';
import { WorkerModule } from '../src/worker.module';

const API = '/api/v1';
const PASSWORD = 'Secret123';
const TIMEOUT_MS = 5000;
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describe('Notifications (e2e)', () => {
  let app: NestExpressApplication;
  let worker: TestingModule;
  let http: Server;
  let url: string;
  let prisma: PrismaService;
  let relay: OutboxRelay;
  let dispatcher: NotificationDispatcher;
  const sockets: Socket[] = [];
  // Fakes for the outside world: nothing reaches Expo or an SMTP server
  const mails: OutgoingMail[] = [];
  const pushes: PushMessage[] = [];
  let pushTicket: (message: PushMessage) => PushTicket = () => ({ status: 'ok', id: randomUUID() });

  beforeAll(async () => {
    const apiRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = apiRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    http = app.getHttpServer() as Server;
    url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    prisma = app.get(PrismaService);

    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(MailService)
      .useValue({ send: (mail: OutgoingMail) => Promise.resolve(void mails.push(mail)) })
      .overrideProvider(ExpoPushClient)
      .useValue({
        send: (messages: PushMessage[]) => {
          pushes.push(...messages);
          return Promise.resolve(messages.map((message) => pushTicket(message)));
        },
      })
      .compile();
    await worker.init();
    relay = worker.get(OutboxRelay);
    dispatcher = worker.get(NotificationDispatcher);
    // Stop the polling timers: the tests call tick() themselves
    relay.onApplicationShutdown();
    dispatcher.onApplicationShutdown();
    // Các file e2e dùng chung một database và để lại hàng trăm sự kiện chưa phát. Không dọn thì drain()
    // phải xử lý hết phần đó, quá 5 giây chờ của ca đầu tiên. Dọn outbox trước vì lượt phát dở có thể tạo thêm lượt giao.
    await prisma.outboxEvent.updateMany({
      where: { publishedAt: null },
      data: { publishedAt: new Date() },
    });
    await prisma.notificationDelivery.updateMany({
      where: { status: 'PENDING' },
      data: { status: 'SKIPPED' },
    });
  });

  afterEach(() => {
    sockets.splice(0).forEach((socket) => socket.disconnect());
    pushTicket = () => ({ status: 'ok', id: randomUUID() });
  });

  afterAll(async () => {
    await worker.close();
    await app.close();
  });

  /** Runs the worker until the outbox and the pending deliveries are empty */
  const drain = async () => {
    for (const job of [relay, dispatcher]) {
      let handled: number;
      do handled = await job.tick();
      while (handled > 0);
    }
  };

  const register = async () => {
    const email = `noti-${unique()}@example.com`;
    const res = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({ fullName: 'Người Dùng Test', email, password: PASSWORD })
      .expect(201);
    const body = res.body as AuthResponse;
    return { id: body.user.id, token: body.accessToken, email };
  };

  const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, token: string) =>
    request(http)[method](`${API}/notifications${path}`).auth(token, { type: 'bearer' });

  const list = async (token: string) =>
    (await call('get', '', token).expect(200)).body as NotificationPage;

  const unread = async (token: string) =>
    ((await call('get', '/unread-count', token).expect(200)).body as { count: number }).count;

  const emit = (type: string, payload: Prisma.InputJsonObject) =>
    app.get(OutboxService).enqueue(prisma, {
      type,
      aggregateType: 'test',
      aggregateId: randomUUID(),
      payload,
    });

  const nextEvent = <T>(socket: Socket, event: string) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No "${event}" event`)), TIMEOUT_MS);
      socket.once(event, (payload: T) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });

  it('rejects calls without a token', async () => {
    for (const [method, path] of [
      ['get', ''],
      ['get', '/unread-count'],
      ['post', '/read-all'],
      ['post', `/${randomUUID()}/read`],
      ['get', '/preferences'],
      ['put', '/preferences'],
      ['put', '/push-token'],
      ['delete', '/push-token'],
    ] as const) {
      const res = await request(http)[method](`${API}/notifications${path}`).expect(401);
      expect(res.body.code).toBe('UNAUTHENTICATED');
    }
  });

  it('welcomes a new user: stored by the worker and pushed to their socket', async () => {
    const user = await register();
    const socket = io(`${url}${RealtimeNamespace}`, {
      auth: { token: user.token },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    sockets.push(socket);
    await nextEvent(socket, ServerEvent.READY);
    const pushed = nextEvent<NotificationView>(socket, ServerEvent.NOTIFICATION_CREATED);

    await drain();

    const event = await pushed;
    expect(event).toMatchObject({ type: 'account.welcome', readAt: null });
    const page = await list(user.token);
    expect(page).toMatchObject({ page: 1, pageSize: 20, total: 1, items: [event] });
    expect(await unread(user.token)).toBe(1);
    const deliveries = await prisma.notificationDelivery.findMany({
      where: { notificationId: event.id },
      orderBy: { channel: 'asc' },
    });
    expect(deliveries).toMatchObject([
      { channel: 'REALTIME', status: 'SENT', attempts: 1 },
      { channel: 'EMAIL', status: 'SENT', attempts: 1 },
    ]);
    expect(mails).toContainEqual({
      to: user.email,
      subject: 'Chào mừng đến với HomeCare',
      text: 'Xin chào Người Dùng Test, tài khoản của bạn đã sẵn sàng.',
    });
  });

  // AC5: phát lại cùng Outbox event phải giữ một thông báo và một lượt push cho đúng khách.
  it('notifies the customer once when cash collection is replayed', async () => {
    const customer = await register();
    const other = await register();
    const token = `ExpoPushToken[${randomUUID()}]`;
    await call('put', '/push-token', customer.token).send({ token }).expect(204);
    await call('put', '/preferences', customer.token)
      .send({ visitReminder: false, quote: false, maintenanceDue: false })
      .expect(200);

    const eventData = { bookingId: randomUUID(), amount: 215_000 };
    const paymentId = randomUUID();
    const type = 'payment.cash_collected';
    const { id: eventId } = await prisma.outboxEvent.create({
      data: {
        type,
        aggregateType: 'payment',
        aggregateId: paymentId,
        payload: {
          ...eventData,
          paymentId,
          customerId: customer.id,
        },
      },
    });
    await drain();
    await prisma.outboxEvent.update({ where: { id: eventId }, data: { publishedAt: null } });
    await drain();

    const title = 'Đã ghi nhận tiền mặt';
    const body =
      'Kỹ thuật viên đã ghi nhận thu 215.000 đ tiền mặt. Nếu chưa đúng, hãy nhắn HomeCare trong mục Chat hỗ trợ.';
    expect((await list(customer.token)).items.filter((item) => item.type === type)).toMatchObject([
      { title, body, data: eventData },
    ]);
    expect((await list(other.token)).items.some((item) => item.type === type)).toBe(false);
    expect(
      pushes.filter((message) => message.to === token && message.title === title),
    ).toMatchObject([{ body, data: eventData }]);
    expect(await prisma.outboxEvent.findUnique({ where: { id: eventId } })).toMatchObject({
      publishedAt: expect.any(Date),
      attempts: 2,
    });
  });

  it('marks as read only for the owner, keeping the first read time', async () => {
    const owner = await register();
    const stranger = await register();
    await drain();
    const [notification] = (await list(owner.token)).items;

    const refused = await call('post', `/${notification!.id}/read`, stranger.token).expect(404);
    expect(refused.body.code).toBe('NOT_FOUND');
    await call('post', '/read-all', stranger.token).expect(204);
    expect(await unread(owner.token)).toBe(1);
    expect((await list(stranger.token)).items.map((n) => n.id)).not.toContain(notification!.id);

    await call('post', `/${notification!.id}/read`, owner.token).expect(204);
    const [first] = (await list(owner.token)).items;
    expect(first!.readAt).not.toBeNull();
    await call('post', `/${notification!.id}/read`, owner.token).expect(204);
    await call('post', '/read-all', owner.token).expect(204);
    expect((await list(owner.token)).items[0]!.readAt).toBe(first!.readAt);
    expect(await unread(owner.token)).toBe(0);
  });

  it('rejects unknown fields and out-of-range paging', async () => {
    const { token } = await register();
    const preferences = { visitReminder: true, quote: true, maintenanceDue: true };
    const refusals = [
      call('put', '/preferences', token).send({ ...preferences, userId: randomUUID() }),
      call('put', '/preferences', token).send({ quote: false }),
      call('put', '/push-token', token).send({ token: 'ExpoPushToken[a]', sessionId: 'x' }),
      call('get', `?userId=${randomUUID()}`, token),
      call('get', '?pageSize=101', token),
      call('post', '/not-a-uuid/read', token),
    ];
    for (const refusal of refusals) {
      const res = await refusal.expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    }
  });

  it('keeps the three switches per user, all on until changed', async () => {
    const user = await register();
    const other = await register();
    const allOn = { visitReminder: true, quote: true, maintenanceDue: true };
    expect((await call('get', '/preferences', user.token).expect(200)).body).toEqual(allOn);

    const changed = { visitReminder: false, quote: true, maintenanceDue: false };
    expect((await call('put', '/preferences', user.token).send(changed).expect(200)).body).toEqual(
      changed,
    );
    expect((await call('get', '/preferences', user.token).expect(200)).body).toEqual(changed);
    expect((await call('get', '/preferences', other.token).expect(200)).body).toEqual(allOn);
  });

  it('creates one notification per dedupeKey, also inside the caller transaction', async () => {
    const user = await register();
    const service = app.get(NotificationsService);
    const data = { bookingId: randomUUID() };
    const count = () =>
      prisma.notification.count({ where: { userId: user.id, type: 'booking.quote_proposed' } });

    const once = `test:${unique()}`;
    await service.send(user.id, 'booking.quote_proposed', data, { dedupeKey: once });
    await service.send(user.id, 'booking.quote_proposed', data, { dedupeKey: once });
    expect(await count()).toBe(1);

    // A duplicate must not abort the caller's transaction
    await prisma.$transaction(async (tx) => {
      await service.send(user.id, 'booking.quote_proposed', data, { dedupeKey: once, tx });
      await service.send(user.id, 'booking.quote_proposed', data, { tx });
    });
    expect(await count()).toBe(2);

    await expect(
      prisma.$transaction(async (tx) => {
        await service.send(user.id, 'booking.quote_proposed', data, { tx });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await count()).toBe(2);
  });

  it('tells the customer and the technician about the statuses that concern them', async () => {
    const customer = await register();
    const technician = await register();
    // Same shape as bookingStatusChangedSchema (HC-18): parsing it here keeps the test on the real contract
    const event = (from: BookingStatus, to: BookingStatus, version: number) =>
      bookingStatusChangedSchema.parse({
        bookingId,
        from,
        to,
        actorId: technician.id,
        actorRole: 'TECHNICIAN',
        version,
        technicianId: technician.id,
        customerId: customer.id,
      });
    const bookingId = randomUUID();
    const titles = async (token: string) =>
      (await list(token)).items
        .filter((n) => n.type === 'booking.status_changed')
        .map((n) => n.title);

    await emit('booking.status_changed', event('PENDING_DISPATCH', 'ASSIGNED', 2));
    await drain();
    expect(await titles(customer.token)).toEqual(['Đã có kỹ thuật viên']);
    expect(await titles(technician.token)).toEqual(['Bạn có đơn mới']);
    const [assigned] = (await list(customer.token)).items;
    expect(assigned.data).toEqual({ bookingId, status: 'ASSIGNED', audience: 'CUSTOMER' });

    await emit('booking.status_changed', event('ASSIGNED', 'EN_ROUTE', 3));
    await emit('booking.status_changed', event('WORK_DONE', 'COMPLETED', 7));
    await drain();
    expect(await titles(customer.token)).toEqual(['Kỹ thuật viên đang đến', 'Đã có kỹ thuật viên']);
    expect(await titles(technician.token)).toEqual(['Bạn có đơn mới']);
  });

  it('leaves an event unpublished when its handler fails', async () => {
    await drain();
    // No such user: storing the notification violates the foreign key
    const userId = randomUUID();
    await emit('identity.user_registered', { userId, email: null, fullName: 'Không Tồn Tại' });
    const event = () =>
      prisma.outboxEvent.findFirstOrThrow({
        where: { payload: { path: ['userId'], equals: userId } },
      });

    await relay.tick();

    const failed = await event();
    expect(failed).toMatchObject({ publishedAt: null, attempts: 1 });
    expect(failed.lastError).toBeTruthy();
    await prisma.outboxEvent.delete({ where: { id: failed.id } });
  });

  it('keeps one push token per session and moves a token to the newest session', async () => {
    const user = await register();
    const login = await request(http)
      .post(`${API}/auth/login`)
      .set('x-client-type', 'mobile')
      .send({ identifier: user.email, password: PASSWORD })
      .expect(200);
    const second = (login.body as AuthResponse).accessToken;
    const token = `ExpoPushToken[${unique()}]`;
    const rows = () => prisma.pushToken.findMany({ where: { userId: user.id } });

    await call('put', '/push-token', user.token).send({ token }).expect(204);
    await call('put', '/push-token', user.token).send({ token }).expect(204);
    const [first] = await rows();
    expect(await rows()).toHaveLength(1);

    await call('put', '/push-token', second).send({ token }).expect(204);
    const moved = await rows();
    expect(moved).toHaveLength(1);
    expect(moved[0]!.sessionId).not.toBe(first!.sessionId);

    // Removing from the old session leaves the new one alone
    await call('delete', '/push-token', user.token).expect(204);
    expect(await rows()).toHaveLength(1);
    await call('delete', '/push-token', second).expect(204);
    expect(await rows()).toHaveLength(0);
  });

  // ---------- PR 2: push and email ----------

  /** A second signed-in device of the same user */
  const signIn = async (email: string) => {
    const res = await request(http)
      .post(`${API}/auth/login`)
      .set('x-client-type', 'mobile')
      .send({ identifier: email, password: PASSWORD })
      .expect(200);
    return (res.body as AuthResponse).accessToken;
  };

  const deliveriesOf = async (userId: string, type: string) =>
    (
      await prisma.notificationDelivery.findMany({
        where: { notification: { userId, type } },
        orderBy: [{ createdAt: 'asc' }, { channel: 'asc' }],
      })
    ).map(({ channel, status }) => ({ channel, status }));

  const enRoute = (customerId: string) =>
    bookingStatusChangedSchema.parse({
      bookingId: randomUUID(),
      from: 'ASSIGNED',
      to: 'EN_ROUTE',
      actorId: null,
      actorRole: 'SYSTEM',
      version: 3,
      technicianId: null,
      customerId,
    });

  it('pushes only to devices still signed in and forgets the others', async () => {
    const customer = await register();
    const tablet = await signIn(customer.email);
    const phoneToken = `ExponentPushToken[${unique()}]`;
    const tabletToken = `ExponentPushToken[${unique()}]`;
    await call('put', '/push-token', customer.token).send({ token: phoneToken }).expect(204);
    await call('put', '/push-token', tablet).send({ token: tabletToken }).expect(204);
    await request(http)
      .post(`${API}/auth/logout`)
      .auth(customer.token, { type: 'bearer' })
      .expect(204);
    await drain();

    await emit('booking.status_changed', enRoute(customer.id));
    await drain();

    const sent = pushes.filter((p) => [phoneToken, tabletToken].includes(p.to));
    expect(sent).toEqual([
      {
        to: tabletToken,
        title: 'Kỹ thuật viên đang đến',
        body: 'Kỹ thuật viên đang trên đường đến chỗ bạn.',
        data: expect.objectContaining({ type: 'booking.status_changed', status: 'EN_ROUTE' }),
      },
    ]);
    const [notification] = (await list(tablet)).items;
    expect(sent[0]!.data.notificationId).toBe(notification!.id);
    expect(
      (await prisma.pushToken.findMany({ where: { userId: customer.id } })).map((t) => t.token),
    ).toEqual([tabletToken]);
    expect(await deliveriesOf(customer.id, 'booking.status_changed')).toEqual([
      { channel: 'REALTIME', status: 'SENT' },
      { channel: 'PUSH', status: 'SENT' },
    ]);
  });

  it('skips the push when no device is registered or Expo no longer knows it', async () => {
    const customer = await register();
    await emit('booking.status_changed', enRoute(customer.id));
    await drain();

    const token = `ExponentPushToken[${unique()}]`;
    await call('put', '/push-token', customer.token).send({ token }).expect(204);
    pushTicket = (message) =>
      message.to === token
        ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }
        : { status: 'ok', id: randomUUID() };
    await emit('booking.status_changed', enRoute(customer.id));
    await drain();

    expect(await deliveriesOf(customer.id, 'booking.status_changed')).toEqual([
      { channel: 'REALTIME', status: 'SENT' },
      { channel: 'PUSH', status: 'SKIPPED' },
      { channel: 'REALTIME', status: 'SENT' },
      { channel: 'PUSH', status: 'SKIPPED' },
    ]);
    expect(await prisma.pushToken.count({ where: { userId: customer.id } })).toBe(0);
  });

  it('keeps a switched-off kind in the in-app list without push', async () => {
    const user = await register();
    const service = app.get(NotificationsService);
    const quote = () =>
      service.send(user.id, 'booking.quote_proposed', { bookingId: randomUUID() });
    const preferences = { visitReminder: true, quote: false, maintenanceDue: true };

    await call('put', '/preferences', user.token).send(preferences).expect(200);
    await quote();
    await call('put', '/preferences', user.token)
      .send({ ...preferences, quote: true })
      .expect(200);
    await quote();

    const deliveries = await prisma.notification.findMany({
      where: { userId: user.id, type: 'booking.quote_proposed' },
      orderBy: { createdAt: 'asc' },
      select: { deliveries: { select: { channel: true }, orderBy: { channel: 'asc' } } },
    });
    expect(deliveries.map((n) => n.deliveries.map((d) => d.channel))).toEqual([
      ['REALTIME'],
      ['REALTIME', 'PUSH'],
    ]);
    // Both still in the in-app list
    expect(
      (await list(user.token)).items.filter((n) => n.type === 'booking.quote_proposed'),
    ).toHaveLength(2);
  });

  it('drops the result of an attempt whose claim ran out, so it cannot overwrite the newer one', async () => {
    await drain();
    const user = await register();
    await relay.tick();
    const repository = worker.get(NotificationRepository);
    const claim = async () => {
      const [claimed] = await repository.claimDueDeliveries('EMAIL', 5, 60);
      if (!claimed) throw new Error('No email delivery is due');
      return claimed;
    };

    const first = await claim();
    expect(first.notification.userId).toBe(user.id);
    expect(first.attempts).toBe(1);
    // The lease runs out while the first worker is still sending: another worker claims it again
    await prisma.notificationDelivery.update({
      where: { id: first.id },
      data: { nextAttemptAt: new Date(0) },
    });
    const second = await claim();
    expect([second.id, second.attempts]).toEqual([first.id, 2]);
    await expect(repository.markDeliverySent(second.id, second.attempts)).resolves.toBe(true);

    // The first worker finishes late, with a failure and with a success: neither is recorded
    await expect(
      repository.markDeliveryFailed(first.id, first.attempts, 'PENDING', new Date(), 'late'),
    ).resolves.toBe(false);
    await expect(repository.markDeliverySent(first.id, first.attempts)).resolves.toBe(false);
    expect(
      await prisma.notificationDelivery.findUnique({
        where: { id: first.id },
        select: { status: true, attempts: true, lastError: true },
      }),
    ).toEqual({ status: 'SENT', attempts: 2, lastError: null });
  });

  // ---------- HC-97: job offer push with Nhận / Từ chối buttons ----------

  describe('job offer push', () => {
    type Technician = { id: string; token: string; pushToken: string };
    let offered: Technician;
    let other: Technician;
    let bookingId: string;
    let offer: { id: string; technicianId: string; expiresAt: Date };

    const createTechnician = async (area: string, rating: number): Promise<Technician> => {
      const email = `noti-tech-${unique()}@example.com`;
      const { id } = await prisma.user.create({
        data: {
          email,
          fullName: 'Kỹ Thuật Viên Test',
          role: 'TECHNICIAN',
          passwordHash: await app.get(PasswordService).hash(PASSWORD),
          technicianProfile: {
            create: { isOnline: true, skills: ['CLEANING'], serviceAreas: [area], rating },
          },
        },
      });
      const token = await signIn(email);
      const pushToken = `ExponentPushToken[${unique()}]`;
      await call('put', '/push-token', token).send({ token: pushToken }).expect(204);
      return { id, token, pushToken };
    };

    const job = (method: 'put', path: string, token: string) =>
      request(http)[method](`${API}/technician/jobs/${bookingId}${path}`).auth(token, {
        type: 'bearer',
      });

    beforeAll(async () => {
      const customer = await register();
      const service = await prisma.service.create({
        data: {
          code: `TEST-${unique()}`,
          domain: 'CLEANING',
          title: 'Dọn nhà test',
          description: 'Dịch vụ kiểm thử',
          basePrice: 100_000,
          durationMin: 60,
        },
      });
      // A fresh area: only these two technicians can be offered the job
      const area = randomUUID();
      const technicians = [await createTechnician(area, 5), await createTechnician(area, 1)];
      const now = Date.now();
      const booking = await prisma.booking.create({
        data: {
          code: `HC-${unique()}`,
          customerId: customer.id,
          serviceId: service.id,
          addressSnapshot: {
            label: 'Nhà',
            line1: '12 Đường A',
            ward: null,
            district: area,
            city: area,
          },
          lat: 10.77,
          lng: 106.7,
          scheduledStart: new Date(now + 3 * 3_600_000),
          scheduledEnd: new Date(now + 4 * 3_600_000),
          status: 'PENDING_DISPATCH',
          paymentMethod: 'CASH',
          subtotal: 100_000,
          total: 100_000,
        },
      });
      bookingId = booking.id;
      await app.get(DispatchHandler).dispatch(bookingId, 0);
      offer = await prisma.dispatchOffer.findFirstOrThrow({
        where: { bookingId, status: 'PENDING' },
      });
      offered = technicians.find((t) => t.id === offer.technicianId)!;
      other = technicians.find((t) => t.id !== offer.technicianId)!;
      await drain();
    });

    it('pushes a new job offer with buttons to the offered technician only', async () => {
      const expiresAt = offer.expiresAt.toISOString();
      expect(pushes.filter((p) => p.to === offered.pushToken)).toEqual([
        {
          to: offered.pushToken,
          title: 'Có việc mới',
          body: expect.stringContaining('Nhận hoặc từ chối trước'),
          data: {
            bookingId,
            offerId: offer.id,
            expiresAt,
            notificationId: expect.any(String),
            type: 'dispatch.offer_created',
          },
          categoryId: 'job_offer',
          channelId: 'job-offers',
          expiration: Math.floor(offer.expiresAt.getTime() / 1000),
        },
      ]);
      expect(pushes.filter((p) => p.to === other.pushToken)).toEqual([]);
      expect(await deliveriesOf(offered.id, 'dispatch.offer_created')).toEqual([
        { channel: 'REALTIME', status: 'SENT' },
        { channel: 'PUSH', status: 'SENT' },
      ]);
      expect(
        await prisma.notification.count({
          where: { userId: other.id, type: 'dispatch.offer_created' },
        }),
      ).toBe(0);
      const [listed] = (await list(offered.token)).items.filter(
        (n) => n.type === 'dispatch.offer_created',
      );
      expect(listed!.data).toEqual({ bookingId, offerId: offer.id, expiresAt });
    });

    it('lets only the offered technician answer the offer', async () => {
      const refusals = [
        job('put', '/status', other.token).send({ to: 'ASSIGNED' }),
        job('put', '/decline', other.token).send({ offerExpiresAt: offer.expiresAt.toISOString() }),
      ];
      for (const refusal of refusals) {
        const res = await refusal.expect(409);
        expect(res.body.code).toBe('BOOKING_INVALID_TRANSITION');
      }

      const accepted = await job('put', '/status', offered.token)
        .send({ to: 'ASSIGNED' })
        .expect(200);
      expect(accepted.body).toMatchObject({ bookingId, status: 'ASSIGNED' });
      await drain();
      expect(pushes.filter((p) => p.to === offered.pushToken).map((p) => p.title)).toEqual([
        'Có việc mới',
        'Bạn có đơn mới',
      ]);
    });

    it('skips the push of an offer already past its deadline', async () => {
      const offerId = randomUUID();
      await app.get(NotificationsService).send(offered.id, 'dispatch.offer_created', {
        bookingId: randomUUID(),
        offerId,
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      });
      await drain();

      const deliveries = await prisma.notificationDelivery.findMany({
        where: {
          notification: { userId: offered.id, data: { path: ['offerId'], equals: offerId } },
        },
        orderBy: { channel: 'asc' },
        select: { channel: true, status: true, lastError: true },
      });
      expect(deliveries).toEqual([
        { channel: 'REALTIME', status: 'SENT', lastError: null },
        { channel: 'PUSH', status: 'SKIPPED', lastError: 'Offer expired' },
      ]);
      expect(pushes.filter((p) => p.data.offerId === offerId)).toEqual([]);
    });
  });
});
