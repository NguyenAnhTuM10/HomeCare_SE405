/**
 * Layer e2e: chat và trả giá giữa hai khách (docs/specs/resale.md §6.7–§6.9, §7, §10, AC10–AC13).
 * Test viết theo spec và hợp đồng, không dựa vào thân hàm service. Tin PUBLISHED được dựng thẳng bằng Prisma
 * (không đi lại luồng kiểm định); mỗi ca tự tạo người và tin riêng. Outbox giao bằng tay qua WorkerModule.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  RealtimeNamespace,
  resaleMessagePageSchema,
  resaleMessageSchema,
  resaleOfferSchema,
  resaleThreadPageSchema,
  resaleThreadSchema,
  ServerEvent,
  type ResaleMessage,
  type ResaleOfferStatus,
  type ResaleThread,
  type UserRole,
} from '@homecare/shared';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModule } from '@nestjs/testing';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { checklistTemplates, services } from '../src/common/bootstrap/catalog-data';
import { OutboxRelay } from '../src/common/outbox/outbox.relay';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { WorkerHost } from '../src/infra/queue';
import { StorageService } from '../src/infra/storage';
import { TokenService } from '../src/modules/identity';
import { NotificationDispatcher } from '../src/modules/notifications/processor/notification.dispatcher';
import { RealtimeService } from '../src/modules/realtime';
import { ResaleModerationRepository } from '../src/modules/resale/repository/resale-moderation.repository';
import { ResaleRepository } from '../src/modules/resale/repository/resale.repository';
import { ReportExpiryService } from '../src/modules/resale/service/report-expiry.service';
import { WorkerModule } from '../src/worker.module';

const API = '/api/v1';
const PRICE = 1_000_000;
const TIMEOUT_MS = 5000;

interface Actor {
  id: string;
  name: string;
  token: string;
}

describe('Resale chat and offers (e2e)', () => {
  let app: NestExpressApplication;
  let worker: TestingModule;
  let http: Server;
  let url: string;
  let prisma: PrismaService;
  let checklistTemplateId: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    const storage = { head: async () => null, read: async () => Buffer.alloc(0) };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue(storage)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    // Cổng thật để socket.io nối được; supertest dùng chung server này.
    await app.listen(0, '127.0.0.1');
    http = app.getHttpServer() as Server;
    url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    prisma = app.get(PrismaService);

    // Đổi giá và ẩn tin trả về tin kèm phiếu, nên cần một mẫu phiếu thật dù test không đi kiểm định.
    const entry = services.find(({ code }) => code === 'inspection-washer');
    const template = checklistTemplates.find(
      ({ serviceCode }) => serviceCode === 'inspection-washer',
    );
    if (!entry || !template) throw new Error('Thiếu dữ liệu nền kiểm định máy giặt');
    const { code, ...data } = entry;
    const service = await prisma.service.upsert({
      where: { code },
      create: { code, ...data },
      update: { ...data, isActive: true },
    });
    checklistTemplateId = (
      await prisma.checklistTemplate.upsert({
        where: { serviceId_version: { serviceId: service.id, version: 1 } },
        create: { serviceId: service.id, version: 1, items: { create: template.items } },
        update: {},
      })
    ).id;

    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(WorkerHost)
      .useValue({})
      .compile();
    worker.useLogger(false);
    await worker.init();
    // Tắt relay định kỳ: test tự quyết lúc nào giao và giao mấy lần.
    worker.get(OutboxRelay).onApplicationShutdown();
    worker.get(NotificationDispatcher).onApplicationShutdown();
  });

  afterEach(() => {
    sockets.splice(0).forEach((socket) => socket.disconnect());
  });

  afterAll(async () => {
    await worker?.close();
    await app?.close();
  });

  // ---------------------------------------------------------------------------------- fixture

  async function actor(role: UserRole = 'CUSTOMER'): Promise<Actor> {
    const name = `Người chat ${randomUUID().slice(0, 8)}`;
    const user = await prisma.user.create({
      data: {
        email: `chat-${randomUUID()}@example.com`,
        fullName: name,
        passwordHash: 'not-used',
        role,
        ...(role === 'TECHNICIAN'
          ? {
              technicianCode: `TECH-${randomUUID()}`,
              technicianProfile: {
                create: { skills: ['INSPECTION' as const], serviceAreas: ['Quận 1'] },
              },
            }
          : {}),
      },
    });
    const token = await app.get(TokenService).signAccessToken({ id: user.id, role }, randomUUID());
    return { id: user.id, name, token };
  }

  // Tin đang hiện, phiếu GOOD đã phát hành còn hạn (§5); người bán có số điện thoại để hiện lại được.
  async function listing(seller: Actor, askingPrice = PRICE) {
    await prisma.user.update({
      where: { id: seller.id },
      data: { phone: `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}` },
    });
    const row = await prisma.resaleListing.create({
      data: {
        sellerId: seller.id,
        category: 'WASHER',
        brand: 'LG',
        model: 'WM-CHAT',
        hasInvoice: false,
        photoKeys: [`resale/listings/${seller.id}/${randomUUID()}.jpg`],
        askingPrice,
        publishedAt: new Date(),
        status: 'PUBLISHED',
        serialKey: `lg:${randomUUID()}`,
      },
    });
    const bookingId = randomUUID();
    const inspection = await prisma.resaleInspection.create({
      data: {
        listingId: row.id,
        bookingId,
        itemSnapshot: {
          category: 'WASHER',
          brand: 'LG',
          model: 'WM-CHAT',
          purchaseYear: null,
          warrantyUntil: null,
          hasInvoice: false,
          photoKeys: row.photoKeys,
        },
        addressSnapshot: { ward: 'Phường 1', district: 'Quận 1', city: 'TP.HCM' },
        checklistTemplateId,
        results: [],
        serial: randomUUID(),
        grade: 'GOOD',
        submittedAt: new Date(),
        issuedAt: new Date(),
        expiresAt: new Date(Date.now() + 20 * 86_400_000),
      },
    });
    await prisma.resaleListing.update({
      where: { id: row.id },
      data: { currentInspectionId: inspection.id },
    });
    return { id: row.id, bookingId };
  }

  async function scenario(askingPrice = PRICE) {
    const [seller, buyer] = await Promise.all([actor(), actor()]);
    return { seller, buyer, item: await listing(seller, askingPrice) };
  }

  // ---------------------------------------------------------------------------------- HTTP

  const call = (who: Actor, method: 'get' | 'post' | 'patch', path: string) =>
    request(http)
      [method](API + path)
      .set('Authorization', `Bearer ${who.token}`);

  const openRaw = (who: Actor, listingId: string) =>
    call(who, 'post', `/resale/listings/${listingId}/thread`);
  async function open(who: Actor, listingId: string): Promise<ResaleThread> {
    return resaleThreadSchema.parse((await openRaw(who, listingId).expect(200)).body);
  }

  const sendRaw = (who: Actor, threadId: string, body: string, clientMessageId = randomUUID()) =>
    call(who, 'post', `/resale/threads/${threadId}/messages`).send({ clientMessageId, body });
  async function send(
    who: Actor,
    threadId: string,
    body: string,
    clientMessageId = randomUUID(),
  ): Promise<ResaleMessage> {
    const response = await sendRaw(who, threadId, body, clientMessageId).expect(200);
    return resaleMessageSchema.parse(response.body);
  }

  const offerRaw = (
    who: Actor,
    listingId: string,
    amount: number,
    message?: string,
    key: string = randomUUID(),
  ) =>
    call(who, 'post', `/resale/listings/${listingId}/offers`)
      .set('Idempotency-Key', key)
      .send({ amount, ...(message ? { message } : {}) });
  // Kết quả tạo đề nghị là thẻ trong chat (ResaleMessage có `offer`).
  async function offer(who: Actor, listingId: string, amount: number, message?: string) {
    const response = await offerRaw(who, listingId, amount, message).expect(201);
    const card = resaleMessageSchema.parse(response.body);
    if (!card.offer) throw new Error('Thẻ trả giá thiếu đề nghị');
    return { ...card, offer: card.offer };
  }

  const answerRaw = (who: Actor, offerId: string, action: 'accept' | 'decline') =>
    call(who, 'post', `/resale/offers/${offerId}/${action}`);
  async function answer(who: Actor, offerId: string, action: 'accept' | 'decline') {
    return resaleOfferSchema.parse((await answerRaw(who, offerId, action).expect(200)).body);
  }

  const threadsOf = async (who: Actor, query = '') =>
    resaleThreadPageSchema.parse(
      (await call(who, 'get', `/resale/threads${query}`).expect(200)).body,
    );
  const detail = async (who: Actor, threadId: string) =>
    resaleThreadSchema.parse(
      (await call(who, 'get', `/resale/threads/${threadId}`).expect(200)).body,
    );
  const history = async (who: Actor, threadId: string, query = '') =>
    resaleMessagePageSchema.parse(
      (await call(who, 'get', `/resale/threads/${threadId}/messages${query}`).expect(200)).body,
    );
  const unread = async (who: Actor) =>
    ((await call(who, 'get', '/resale/unread').expect(200)).body as { unreadCount: number })
      .unreadCount;
  const read = (who: Actor, threadId: string, upToMessageId: string) =>
    call(who, 'post', `/resale/threads/${threadId}/read`).send({ upToMessageId });

  const changePrice = (seller: Actor, listingId: string, askingPrice: number) =>
    call(seller, 'patch', `/resale/my/listings/${listingId}`).send({ askingPrice });
  const hide = (seller: Actor, listingId: string) =>
    call(seller, 'post', `/resale/my/listings/${listingId}/hide`).send({ reason: 'PAUSED' });
  // §6.1: khiếu nại phí kiểm định đi vào resale bằng sự kiện của support, giao qua worker thật.
  const openDispute = (bookingId: string) =>
    worker
      .get(EventEmitter2)
      .emitAsync(
        'dispute.opened',
        { bookingId, disputeId: randomUUID(), occurredAt: new Date().toISOString() },
        { eventId: randomUUID() },
      );

  const refundInFull = (bookingId: string, customerId: string) =>
    worker.get(EventEmitter2).emitAsync(
      'refund.succeeded',
      {
        refundId: randomUUID(),
        paymentId: randomUUID(),
        bookingId,
        destination: 'VOUCHER',
        amount: 175_000,
        voucherCode: null,
        succeededAt: new Date().toISOString(),
        customerId,
        disputeId: null,
        fullyRefunded: true,
      },
      { eventId: randomUUID() },
    );

  const offerRow = (id: string) => prisma.resaleOffer.findUniqueOrThrow({ where: { id } });
  const offerCount = (listingId: string) => prisma.resaleOffer.count({ where: { listingId } });
  const messageCount = (threadId: string) => prisma.resaleMessage.count({ where: { threadId } });

  // Giao mọi sự kiện outbox loại `type` có nhắc tới một trong các id; `times` > 1 là giao lặp.
  async function deliver(type: string, ids: string[], times = 1) {
    const events = (await prisma.outboxEvent.findMany({ where: { type } })).filter((event) => {
      const text = JSON.stringify([event.aggregateId, event.payload]);
      return ids.some((id) => text.includes(id));
    });
    expect(events.length).toBeGreaterThan(0);
    for (let i = 0; i < times; i++)
      for (const event of events)
        await worker.get(EventEmitter2).emitAsync(type, event.payload, { eventId: event.id });
  }

  // ---------------------------------------------------------------------------------- socket

  const nextEvent = <T = unknown>(socket: Socket, event: string) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No "${event}" event`)), TIMEOUT_MS);
      socket.once(event, (payload: T) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });

  async function connect(who: Actor) {
    const socket = io(`${url}${RealtimeNamespace}`, {
      auth: { token: who.token },
      transports: ['websocket'],
      reconnection: false,
      autoConnect: false,
      forceNew: true,
    });
    sockets.push(socket);
    const received: { event: string; payload: unknown }[] = [];
    socket.onAny((event: string, payload: unknown) => received.push({ event, payload }));
    const ready = nextEvent(socket, ServerEvent.READY);
    socket.connect();
    await ready;
    return { socket, received, userId: who.id };
  }

  type Client = Awaited<ReturnType<typeof connect>>;

  // Redis giao theo thứ tự phát: mốc gửi sau tới rồi thì mọi sự kiện trước đó cũng đã tới.
  async function flush({ socket, userId }: Client) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    const marker = nextEvent(socket, ServerEvent.NOTIFICATION_CREATED);
    app.get(RealtimeService).emitToUser(userId, ServerEvent.NOTIFICATION_CREATED, { marker: 1 });
    await marker;
  }

  const payloadsOf = (client: Client, event: string) =>
    client.received.filter((entry) => entry.event === event).map(({ payload }) => payload);

  // ---------------------------------------------------------------------------------- M3.1

  describe('access control', () => {
    // M3.1, AC11: người ngoài không được biết cuộc trò chuyện hay đề nghị có tồn tại.
    it('returns 404 on every id route to outsiders, exactly like unknown ids', async () => {
      const { seller, buyer, item } = await scenario();
      const thread = await open(buyer, item.id);
      const mine = await send(buyer, thread.id, 'Máy còn không bạn?');
      const card = await offer(buyer, item.id, 700_000);
      const outsider = await actor();
      const otherSeller = await actor();
      await listing(otherSeller);

      for (const who of [outsider, otherSeller]) {
        for (const [threadId, offerId] of [
          [thread.id, card.offer.id],
          [randomUUID(), randomUUID()],
        ]) {
          const responses = [
            await call(who, 'get', `/resale/threads/${threadId}`),
            await call(who, 'get', `/resale/threads/${threadId}/messages`),
            await sendRaw(who, threadId, 'chen ngang'),
            await read(who, threadId, mine.id),
            await answerRaw(who, offerId, 'accept'),
            await answerRaw(who, offerId, 'decline'),
          ];
          expect(responses.map(({ status }) => status)).toEqual([404, 404, 404, 404, 404, 404]);
        }
        expect((await threadsOf(who)).items).toEqual([]);
        expect(await unread(who)).toBe(0);
      }
      await openRaw(outsider, randomUUID()).expect(404);
      await offerRaw(outsider, randomUUID(), 700_000).expect(404);

      expect(await messageCount(thread.id)).toBe(2);
      expect((await offerRow(card.offer.id)).status).toBe('PENDING');
      expect((await history(seller, thread.id)).items.map(({ readAt }) => readAt)).toEqual([
        null,
        null,
      ]);
    });

    // M3.1: chỉ CUSTOMER; KTV, admin 403, chưa đăng nhập 401.
    it('rejects technicians, admins and anonymous callers on every route', async () => {
      const { buyer, item } = await scenario();
      const thread = await open(buyer, item.id);
      const card = await offer(buyer, item.id, 700_000);
      const message = { clientMessageId: randomUUID(), body: 'x' };
      const routes: ['get' | 'post', string, object?][] = [
        ['post', `/resale/listings/${item.id}/thread`],
        ['get', '/resale/threads'],
        ['get', '/resale/unread'],
        ['get', `/resale/threads/${thread.id}`],
        ['get', `/resale/threads/${thread.id}/messages`],
        ['post', `/resale/threads/${thread.id}/messages`, message],
        ['post', `/resale/threads/${thread.id}/read`, { upToMessageId: card.id }],
        ['post', `/resale/listings/${item.id}/offers`, { amount: 800_000 }],
        ['post', `/resale/offers/${card.offer.id}/accept`],
        ['post', `/resale/offers/${card.offer.id}/decline`],
      ];
      const tech = await actor('TECHNICIAN');
      const admin = await actor('ADMIN');
      for (const [method, path, body] of routes) {
        for (const who of [tech, admin]) {
          await call(who, method, path).set('Idempotency-Key', randomUUID()).send(body).expect(403);
        }
        await request(http)
          [method](API + path)
          .set('Idempotency-Key', randomUUID())
          .send(body)
          .expect(401);
      }
      expect(await messageCount(thread.id)).toBe(1);
      expect(await offerCount(item.id)).toBe(1);
      expect((await offerRow(card.offer.id)).status).toBe('PENDING');
    });

    // M3.1, AC11: hai người mua cùng một tin tách biệt nhau, kể cả qua con trỏ `before`.
    it('keeps two buyers of one listing apart, even with a foreign cursor', async () => {
      const { seller, buyer, item } = await scenario();
      const second = await actor();
      const a = await open(buyer, item.id);
      const b = await open(second, item.id);
      expect(a.id).not.toBe(b.id);
      const fromA = await send(buyer, a.id, 'riêng của người mua A');
      const fromB = await send(second, b.id, 'riêng của người mua B');

      await call(second, 'get', `/resale/threads/${a.id}`).expect(404);
      await call(second, 'get', `/resale/threads/${a.id}/messages?before=${fromB.id}`).expect(404);
      expect((await threadsOf(second)).items.map(({ id }) => id)).toEqual([b.id]);
      expect((await history(second, b.id)).items.map(({ id }) => id)).toEqual([fromB.id]);

      // Con trỏ của cuộc kia: trang của chính mình, trang rỗng hoặc 404; tuyệt đối không lộ tin của A.
      const leak = await call(second, 'get', `/resale/threads/${b.id}/messages?before=${fromA.id}`);
      expect([200, 404]).toContain(leak.status);
      expect(JSON.stringify(leak.body)).not.toContain('riêng của người mua A');
      expect(JSON.stringify(leak.body)).not.toContain(a.id);
      expect((await threadsOf(seller)).items.map(({ id }) => id).sort()).toEqual(
        [a.id, b.id].sort(),
      );
    });

    // M3.1: socket chỉ tới hai người trong cuộc, mỗi người đúng một lần.
    it('emits a new message once to both sides and never to outsiders', async () => {
      const { seller, buyer, item } = await scenario();
      const second = await actor();
      const thread = await open(buyer, item.id);
      await open(second, item.id);
      const [onBuyer, onSeller, onSecond, onOutsider] = await Promise.all(
        [buyer, seller, second, await actor()].map(connect),
      );

      const arrived = [onBuyer, onSeller].map(({ socket }) =>
        nextEvent(socket, ServerEvent.RESALE_MESSAGE_CREATED),
      );
      const message = await send(buyer, thread.id, 'Chiều mai qua xem được không?');
      await Promise.all(arrived);
      await Promise.all([onBuyer, onSeller, onSecond, onOutsider].map(flush));

      for (const client of [onBuyer, onSeller]) {
        const payloads = payloadsOf(client, ServerEvent.RESALE_MESSAGE_CREATED);
        expect(payloads).toHaveLength(1);
        expect(resaleMessageSchema.parse(payloads[0])).toMatchObject({
          id: message.id,
          threadId: thread.id,
          senderSide: 'BUYER',
          body: 'Chiều mai qua xem được không?',
        });
      }
      for (const client of [onSecond, onOutsider]) {
        expect(payloadsOf(client, ServerEvent.RESALE_MESSAGE_CREATED)).toEqual([]);
      }
    });
  });

  // ---------------------------------------------------------------------------------- M3.2, M3.6

  describe('concurrent writes', () => {
    it('keeps both messages and the answer across 20 concurrent rounds', async () => {
      const { seller, buyer, item } = await scenario();
      const thread = await open(buyer, item.id);
      const expected: { id: string; body: string }[] = [];
      for (let round = 0; round < 20; round++) {
        const card = await offer(buyer, item.id, 700_000);
        const buyerText = `Người mua lượt ${round}`;
        const sellerText = `Người bán lượt ${round}`;
        // §6.7–6.9: hai chiều gửi và trả lời cùng tranh khóa của đúng một cặp người dùng.
        const locks = jest.spyOn(app.get(ResaleModerationRepository), 'lockUser');
        try {
          const [fromBuyer, fromSeller, result] = await Promise.all([
            send(buyer, thread.id, buyerText),
            send(seller, thread.id, sellerText),
            answer(seller, card.offer.id, 'decline'),
          ]);
          // Các giao dịch xen kẽ nhau nên chỉ so thứ tự khóa trong từng giao dịch.
          const transactions = new Set(locks.mock.calls.map(([, tx]) => tx));
          expect(transactions.size).toBe(3);
          for (const transaction of transactions) {
            const ids = locks.mock.calls.filter(([, tx]) => tx === transaction).map(([id]) => id);
            expect(ids).toEqual([buyer.id, seller.id].sort());
          }
          expect(result).toMatchObject({ id: card.offer.id, status: 'DECLINED' });
          expect((await offerRow(card.offer.id)).status).toBe('DECLINED');
          expected.push(
            { id: card.id, body: card.body },
            { id: fromBuyer.id, body: buyerText },
            { id: fromSeller.id, body: sellerText },
          );
        } finally {
          locks.mockRestore();
        }
        // Đưa đề nghị đã trả lời ra ngoài cửa sổ 24 giờ để không vướng hạn mức §6.9.
        await prisma.resaleOffer.update({
          where: { id: card.offer.id },
          data: { createdAt: new Date(Date.now() - 25 * 3_600_000) },
        });
      }
      expect(await messageCount(thread.id)).toBe(60);
      for (const who of [buyer, seller]) {
        const page = await history(who, thread.id, '?limit=100');
        expect(page.items.map(({ id, body }) => ({ id, body }))).toEqual(
          expect.arrayContaining(expected),
        );
      }
    }, 60_000);

    it('serializes two profile edits and invalidates the inspection once', async () => {
      const { seller, item } = await scenario();
      await hide(seller, item.id).expect(200);
      const where = { listingId: item.id };
      const before = await prisma.resaleListingHistory.findMany({ where });
      const key = `resale/listings/${seller.id}/${randomUUID()}.jpg`;
      const withPhoto = { brand: 'LG', model: 'WM-NEW', photoKeys: [key] };
      const withoutPhoto = { brand: 'Samsung', model: 'WM-OTHER' };
      const edit = (body: object) =>
        call(seller, 'patch', `/resale/my/listings/${item.id}`).send(body).expect(200);

      // §6.7: chỉ một yêu cầu phải chờ kho ảnh, cả hai đều đổi nhận dạng máy.
      const head = jest
        .spyOn(app.get(StorageService), 'head')
        .mockImplementation(async (path) =>
          path === key ? { size: 1024, contentType: 'image/jpeg' } : null,
        );
      const updates = jest.spyOn(app.get(ResaleRepository), 'updateInspection');
      try {
        await Promise.all([edit(withPhoto), edit(withoutPhoto)]);
        expect(head).toHaveBeenCalledWith(key);
        // Đọc lại phiếu chỉ thấy lần ghi cuối, nên đếm cả các lần ghi vô hiệu.
        expect(updates.mock.calls.filter(([, data]) => data.invalidatedAt != null)).toHaveLength(1);
      } finally {
        updates.mockRestore();
        head.mockRestore();
      }

      // PATCH không gửi ảnh phải giữ ảnh do lệnh kia ghi, dù lệnh nào về sau.
      const row = await prisma.resaleListing.findUniqueOrThrow({ where: { id: item.id } });
      expect(row).toMatchObject({ status: 'DRAFT', currentInspectionId: null, photoKeys: [key] });
      expect([withPhoto, { ...withoutPhoto, photoKeys: [key] }]).toContainEqual({
        brand: row.brand,
        model: row.model,
        photoKeys: row.photoKeys,
      });
      const edits = await prisma.resaleListingHistory.findMany({
        where: { ...where, id: { notIn: before.map(({ id }) => id) } },
        select: { from: true, to: true, actorId: true },
      });
      // §5: chỉ lần đầu còn phiếu để vô hiệu, lần sau sửa trên bản nháp.
      expect(edits).toHaveLength(2);
      expect(edits).toEqual(
        expect.arrayContaining([
          { from: 'HIDDEN', to: 'DRAFT', actorId: seller.id },
          { from: 'DRAFT', to: 'DRAFT', actorId: seller.id },
        ]),
      );
      expect(await prisma.resaleInspection.findMany({ where })).toMatchObject([
        { bookingId: item.bookingId, invalidatedAt: expect.any(Date) },
      ]);
    });
  });

  describe('sending messages', () => {
    // M3.2, AC11: gửi lại cùng clientMessageId không tạo tin trùng.
    it('returns the original message for a repeated clientMessageId', async () => {
      const { buyer, item } = await scenario();
      const thread = await open(buyer, item.id);
      const clientMessageId = randomUUID();
      const first = await send(buyer, thread.id, 'lần đầu', clientMessageId);
      const again = await send(buyer, thread.id, 'lần đầu', clientMessageId);
      const changed = await send(buyer, thread.id, 'nội dung khác', clientMessageId);

      expect([again.id, changed.id]).toEqual([first.id, first.id]);
      expect([again.body, changed.body]).toEqual(['lần đầu', 'lần đầu']);
      const rows = await prisma.resaleMessage.findMany({ where: { threadId: thread.id } });
      expect(rows).toEqual([
        expect.objectContaining({ id: first.id, body: 'lần đầu', senderId: buyer.id }),
      ]);
    });

    it('creates one row when the same clientMessageId is sent in parallel', async () => {
      for (let round = 0; round < 3; round++) {
        const { buyer, item } = await scenario();
        const thread = await open(buyer, item.id);
        const clientMessageId = randomUUID();
        const [a, b] = await Promise.all([
          send(buyer, thread.id, 'bấm hai lần', clientMessageId),
          send(buyer, thread.id, 'bấm hai lần', clientMessageId),
        ]);
        expect(a.id).toBe(b.id);
        expect(await messageCount(thread.id)).toBe(1);
      }
    });

    it('treats the same clientMessageId in two threads as two messages', async () => {
      const first = await scenario();
      const otherItem = await listing(await actor());
      const a = await open(first.buyer, first.item.id);
      const b = await open(first.buyer, otherItem.id);
      const clientMessageId = randomUUID();
      const inA = await send(first.buyer, a.id, 'cho tin A', clientMessageId);
      const inB = await send(first.buyer, b.id, 'cho tin B', clientMessageId);

      expect(inB.id).not.toBe(inA.id);
      expect(inB).toMatchObject({ threadId: b.id, body: 'cho tin B' });
      expect([await messageCount(a.id), await messageCount(b.id)]).toEqual([1, 1]);
    });

    it('rejects blank, oversized and unknown-field bodies', async () => {
      const { buyer, item } = await scenario();
      const thread = await open(buyer, item.id);
      await sendRaw(buyer, thread.id, '   ').expect(400);
      await sendRaw(buyer, thread.id, 'a'.repeat(1001)).expect(400);
      await call(buyer, 'post', `/resale/threads/${thread.id}/messages`)
        .send({ clientMessageId: randomUUID(), body: 'x', senderId: buyer.id })
        .expect(400);
      expect(await messageCount(thread.id)).toBe(0);
    });

    // M3.6, AC11: chat đồ cũ không che số điện thoại hay link (§6.8).
    it('stores phone numbers and links verbatim', async () => {
      const { seller, buyer, item } = await scenario();
      const thread = await open(buyer, item.id);
      const body = 'Gọi mình 0912345678 nhé, ảnh thêm ở https://example.com/may-giat?id=1';
      const sent = await send(buyer, thread.id, body);

      expect(sent.body).toBe(body);
      expect((await prisma.resaleMessage.findUniqueOrThrow({ where: { id: sent.id } })).body).toBe(
        body,
      );
      expect((await history(seller, thread.id)).items[0].body).toBe(body);
    });
  });

  // ---------------------------------------------------------------------------------- M3.3, M3.8

  describe('thread lifecycle', () => {
    // M3.8: mỗi cặp (tin, người mua) đúng một cuộc; chưa ai nhắn thì người bán chưa thấy.
    it('opens one thread per buyer and hides it from the seller until the first message', async () => {
      const { seller, buyer, item } = await scenario();
      const [a, b] = await Promise.all([open(buyer, item.id), open(buyer, item.id)]);
      expect(a.id).toBe(b.id);
      expect((await open(buyer, item.id)).id).toBe(a.id);
      expect(await prisma.resaleThread.findMany({ where: { listingId: item.id } })).toEqual([
        expect.objectContaining({ id: a.id, buyerId: buyer.id, sellerId: seller.id }),
      ]);
      expect(a).toMatchObject({
        side: 'BUYER',
        otherName: seller.name,
        mode: 'OPEN',
        lastMessage: null,
        unreadCount: 0,
        activeOffer: null,
        listing: { id: item.id, askingPrice: PRICE, available: true },
      });
      expect((await threadsOf(seller)).items).toEqual([]);

      await send(buyer, a.id, 'Chào bạn');
      expect((await threadsOf(seller)).items).toEqual([
        expect.objectContaining({
          id: a.id,
          side: 'SELLER',
          otherName: buyer.name,
          unreadCount: 1,
          lastMessage: expect.objectContaining({ body: 'Chào bạn', senderSide: 'BUYER' }),
        }),
      ]);
    });

    it('refuses the seller on their own listing', async () => {
      const { seller, item } = await scenario();
      expect((await openRaw(seller, item.id).expect(409)).body).toMatchObject({
        code: 'RESALE_OWN_LISTING',
      });
      expect((await offerRaw(seller, item.id, 700_000).expect(409)).body).toMatchObject({
        code: 'RESALE_OWN_LISTING',
      });
      expect(await prisma.resaleThread.count({ where: { listingId: item.id } })).toBe(0);
      expect(await offerCount(item.id)).toBe(0);
    });

    // M3.3, AC10: tin ẩn không mở chat mới, không trả giá; cuộc cũ vẫn nhắn được.
    it('keeps old chats writable on a hidden listing and allows new ones after republishing', async () => {
      const { seller, buyer, item } = await scenario();
      const thread = await open(buyer, item.id);
      await send(buyer, thread.id, 'trước khi ẩn');
      await hide(seller, item.id).expect(200);
      const late = await actor();

      await openRaw(late, item.id).expect(404);
      await send(buyer, thread.id, 'sau khi ẩn');
      await send(seller, thread.id, 'mình vẫn trả lời được');
      const refused = await offerRaw(buyer, item.id, 700_000);
      // Spec không nêu mã cho ca này: tin không còn hiện (404) hoặc đề nghị không hợp lệ (409).
      expect([404, 409]).toContain(refused.status);
      expect(await offerCount(item.id)).toBe(0);
      expect(await detail(buyer, thread.id)).toMatchObject({
        mode: 'OPEN',
        listing: { available: false },
      });

      await call(seller, 'post', `/resale/my/listings/${item.id}/publish`)
        .send({ askingPrice: PRICE })
        .expect(200);
      expect((await open(late, item.id)).id).not.toBe(thread.id);
      expect((await detail(buyer, thread.id)).listing.available).toBe(true);
    });

    // M3.3, §6.1, §6.8: tin đang khiếu nại thì chỉ xem lại.
    it('makes a disputed listing read-only', async () => {
      const { seller, buyer, item } = await scenario();
      const thread = await open(buyer, item.id);
      await send(buyer, thread.id, 'trước khiếu nại');
      await openDispute(item.bookingId);

      for (const who of [buyer, seller]) {
        expect((await sendRaw(who, thread.id, 'bị chặn').expect(409)).body).toMatchObject({
          code: 'CHAT_READ_ONLY',
        });
        expect((await history(who, thread.id)).items.map(({ body }) => body)).toEqual([
          'trước khiếu nại',
        ]);
        expect((await detail(who, thread.id)).mode).toBe('READ_ONLY');
      }
      await openRaw(await actor(), item.id).expect(404);
      expect(await messageCount(thread.id)).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------------- M3.4

  describe('offer rules', () => {
    // M3.4, AC12: sàn 50% làm tròn lên, trần dưới giá đăng.
    it('accepts offers from half the price (rounded up) to below the price', async () => {
      const { buyer, item } = await scenario(1_000_001);
      for (const amount of [500_000, 1_000_001, 1_000_002]) {
        expect((await offerRaw(buyer, item.id, amount).expect(400)).body).toMatchObject({
          code: 'RESALE_OFFER_TOO_LOW',
        });
      }
      expect(await offerCount(item.id)).toBe(0);
      const card = await offer(buyer, item.id, 500_001, 'Bớt cho mình nhé');
      expect(card).toMatchObject({
        senderSide: 'BUYER',
        offer: {
          amount: 500_001,
          listingPrice: 1_000_001,
          message: 'Bớt cho mình nhé',
          status: 'PENDING',
          respondedAt: null,
        },
      });
      // Chưa có cuộc trò chuyện thì server mở luôn, thẻ nằm trong chat.
      expect(await offerRow(card.offer.id)).toMatchObject({
        threadId: card.threadId,
        listingId: item.id,
        buyerId: buyer.id,
        amount: 500_001,
      });
      expect(await prisma.resaleMessage.findMany({ where: { threadId: card.threadId } })).toEqual([
        expect.objectContaining({ id: card.id, offerId: card.offer.id }),
      ]);
    });

    it('never goes below 100,000', async () => {
      const { buyer, item } = await scenario(150_000);
      expect((await offerRaw(buyer, item.id, 99_999).expect(400)).body).toMatchObject({
        code: 'RESALE_OFFER_TOO_LOW',
      });
      expect(await offerCount(item.id)).toBe(0);
      expect((await offer(buyer, item.id, 100_000)).offer.amount).toBe(100_000);
    });

    // M3.4, AC12: tối đa 3 lần trong 24 giờ trượt, tính theo từng người mua và từng tin.
    it('limits each buyer to three offers per listing per 24 hours', async () => {
      const { buyer, item } = await scenario();
      await offer(buyer, item.id, 600_000);
      await offer(buyer, item.id, 610_000);
      const third = await offer(buyer, item.id, 620_000);
      expect((await offerRaw(buyer, item.id, 630_000).expect(429)).body).toMatchObject({
        code: 'RESALE_OFFER_LIMIT',
      });
      expect(await offerCount(item.id)).toBe(3);
      expect((await offerRow(third.offer.id)).status).toBe('PENDING');

      await offer(await actor(), item.id, 630_000);
      await offer(buyer, (await listing(await actor())).id, 630_000);

      await prisma.resaleOffer.updateMany({
        where: { listingId: item.id, buyerId: buyer.id },
        data: { createdAt: new Date(Date.now() - 25 * 3_600_000) },
      });
      await offer(buyer, item.id, 630_000);
    });

    // M3.4: Idempotency-Key bắt buộc (§6.7); gửi lại cùng khóa chỉ một đề nghị.
    it('requires an Idempotency-Key and replays it without a second offer', async () => {
      const { buyer, item } = await scenario();
      const missing = await call(buyer, 'post', `/resale/listings/${item.id}/offers`)
        .send({ amount: 700_000 })
        .expect(400);
      expect(missing.body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
      expect(await offerCount(item.id)).toBe(0);

      const key = randomUUID();
      const first = await offerRaw(buyer, item.id, 700_000, undefined, key).expect(201);
      await offerRaw(buyer, item.id, 700_000, undefined, key)
        .expect(201)
        .expect('Idempotent-Replayed', 'true')
        .expect(first.body);
      expect(await offerCount(item.id)).toBe(1);
    });

    it('rejects client-controlled fields and a note over 50 characters', async () => {
      const { buyer, item } = await scenario();
      const post = (body: object) =>
        call(buyer, 'post', `/resale/listings/${item.id}/offers`)
          .set('Idempotency-Key', randomUUID())
          .send(body);
      await post({ amount: 700_000, message: 'a'.repeat(51) }).expect(400);
      await post({ amount: 700_000, status: 'ACCEPTED' }).expect(400);
      await post({ amount: 700_000.5 }).expect(400);
      expect(await offerCount(item.id)).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------------- M3.11

  describe('offer transitions', () => {
    // M3.11, AC12: đề nghị mới đóng đề nghị PENDING và cả ACCEPTED cũ (§6.9).
    it('closes the previous pending or accepted offer when a new one is made', async () => {
      const { seller, buyer, item } = await scenario();
      const a = await offer(buyer, item.id, 600_000);
      const b = await offer(buyer, item.id, 650_000);
      expect((await offerRow(a.offer.id)).status).toBe('CLOSED');
      expect((await offerRow(b.offer.id)).status).toBe('PENDING');

      const accepted = await answer(seller, b.offer.id, 'accept');
      expect(accepted).toMatchObject({ status: 'ACCEPTED', respondedAt: expect.any(String) });
      expect((await detail(buyer, b.threadId)).activeOffer).toMatchObject({
        id: b.offer.id,
        status: 'ACCEPTED',
      });

      const c = await offer(buyer, item.id, 700_000);
      expect((await offerRow(b.offer.id)).status).toBe('CLOSED');
      expect((await detail(seller, c.threadId)).activeOffer).toMatchObject({
        id: c.offer.id,
        status: 'PENDING',
      });
      expect(
        await prisma.resaleOffer.count({
          where: { listingId: item.id, status: { in: ['PENDING', 'ACCEPTED'] } },
        }),
      ).toBe(1);
    });

    // M3.11: chỉ người bán của tin trả lời được.
    it('lets only the listing seller answer', async () => {
      const { seller, buyer, item } = await scenario();
      const other = await scenario();
      const card = await offer(buyer, item.id, 700_000);
      for (const who of [buyer, other.seller, other.buyer]) {
        await answerRaw(who, card.offer.id, 'accept').expect(404);
        await answerRaw(who, card.offer.id, 'decline').expect(404);
      }
      expect((await offerRow(card.offer.id)).status).toBe('PENDING');
      expect((await answer(seller, card.offer.id, 'decline')).status).toBe('DECLINED');
    });

    it('refuses to answer declined or closed offers', async () => {
      const { seller, buyer, item } = await scenario();
      const declined = await offer(buyer, item.id, 600_000);
      await answer(seller, declined.offer.id, 'decline');
      const closed = await offer(buyer, item.id, 650_000);
      await offer(buyer, item.id, 700_000);

      for (const [id, status] of [
        [declined.offer.id, 'DECLINED'],
        [closed.offer.id, 'CLOSED'],
      ] as const) {
        for (const action of ['accept', 'decline'] as const) {
          expect((await answerRaw(seller, id, action).expect(409)).body).toMatchObject({
            code: 'RESALE_OFFER_INVALID',
          });
        }
        expect((await offerRow(id)).status).toBe(status);
      }
    });

    // 'expiry' chạy đúng processor của job hết hạn; 'full refund' là đường vô hiệu phiếu (§6.1, §6.2).
    const changes = ['price change', 'hiding', 'dispute', 'expiry', 'full refund'] as const;
    const cases = changes.flatMap((change) =>
      (['PENDING', 'ACCEPTED'] as const).map((from) => [from, change] as const),
    );

    // M3.11, AC13: đổi giá, ẩn tin, mở khiếu nại đều đóng đề nghị đang sống (§6.9).
    it.each(cases)('closes a %s offer on %s', async (from, change) => {
      const { seller, buyer, item } = await scenario();
      const card = await offer(buyer, item.id, 700_000);
      if (from === 'ACCEPTED') await answer(seller, card.offer.id, 'accept');

      if (change === 'price change') await changePrice(seller, item.id, 900_000).expect(200);
      else if (change === 'hiding') await hide(seller, item.id).expect(200);
      else if (change === 'dispute') await openDispute(item.bookingId);
      else if (change === 'expiry') {
        const report = await prisma.resaleInspection.update({
          where: { bookingId: item.bookingId },
          data: { expiresAt: new Date(Date.now() - 1000) },
        });
        await worker.get(ReportExpiryService).expire(item.id, report.id);
      } else await refundInFull(item.bookingId, seller.id);

      expect((await offerRow(card.offer.id)).status).toBe('CLOSED');
      expect((await detail(buyer, card.threadId)).activeOffer).toBeNull();
      expect((await answerRaw(seller, card.offer.id, 'accept').expect(409)).body).toMatchObject({
        code: 'RESALE_OFFER_INVALID',
      });
    });

    it('keeps the offer when the price is unchanged and never reopens a declined one', async () => {
      const { seller, buyer, item } = await scenario();
      const declined = await offer(buyer, item.id, 600_000);
      await answer(seller, declined.offer.id, 'decline');
      const live = await offer(buyer, item.id, 700_000);

      await changePrice(seller, item.id, PRICE).expect(200);
      expect((await offerRow(live.offer.id)).status).toBe('PENDING');
      await changePrice(seller, item.id, 900_000).expect(200);
      expect((await offerRow(live.offer.id)).status).toBe('CLOSED');
      expect((await offerRow(declined.offer.id)).status).toBe('DECLINED');
    });

    // M3.5, AC13: đồng ý đúng lúc đổi giá hoặc ẩn tin; không còn đề nghị ACCEPTED theo tin cũ (§6.7).
    it.each(['price', 'hide'] as const)(
      'never leaves an accepted offer when accept races %s',
      async (change) => {
        for (let round = 0; round < 5; round++) {
          const { seller, buyer, item } = await scenario();
          const card = await offer(buyer, item.id, 700_000);
          const [accepted, changed] = await Promise.all([
            answerRaw(seller, card.offer.id, 'accept'),
            change === 'price' ? changePrice(seller, item.id, 900_000) : hide(seller, item.id),
          ]);

          expect(changed.status).toBe(200);
          expect([200, 409]).toContain(accepted.status);
          if (accepted.status === 409)
            expect(accepted.body).toMatchObject({ code: 'RESALE_OFFER_INVALID' });
          else expect(accepted.body).toMatchObject({ listingPrice: PRICE });
          expect((await offerRow(card.offer.id)).status).toBe('CLOSED');
        }
      },
    );
  });

  // ---------------------------------------------------------------------------------- M3.9, M3.10

  describe('pagination and read state', () => {
    // M3.9: cùng một `created_at` thì phân trang vẫn đủ, không trùng, theo id giảm dần.
    it('pages through messages that share one timestamp', async () => {
      const { buyer, item } = await scenario();
      const thread = await open(buyer, item.id);
      const createdAt = new Date();
      const ids = Array.from({ length: 7 }, () => randomUUID() as string).sort();
      // Chèn lộn xộn để thứ tự trả về không thể ăn theo thứ tự chèn.
      await prisma.resaleMessage.createMany({
        data: [3, 0, 6, 1, 5, 2, 4].map((index) => ({
          id: ids[index],
          threadId: thread.id,
          senderId: buyer.id,
          clientMessageId: randomUUID(),
          body: `tin ${index}`,
          createdAt,
        })),
      });
      await prisma.resaleThread.update({
        where: { id: thread.id },
        data: { lastMessageAt: createdAt },
      });

      const pages: string[][] = [];
      let before: string | null = null;
      do {
        const page: Awaited<ReturnType<typeof history>> = await history(
          buyer,
          thread.id,
          `?limit=3${before ? `&before=${before}` : ''}`,
        );
        pages.push(page.items.map(({ id }) => id));
        before = page.nextCursor;
      } while (before && pages.length < 5);

      const expected = [...ids].reverse();
      expect(pages).toEqual([expected.slice(0, 3), expected.slice(3, 6), expected.slice(6)]);
    });

    it('pages through threads that share one timestamp', async () => {
      const { seller, item } = await scenario();
      const lastMessageAt = new Date();
      const ids = Array.from({ length: 7 }, () => randomUUID() as string).sort();
      for (const index of [3, 0, 6, 1, 5, 2, 4]) {
        const buyer = await actor();
        await prisma.resaleThread.create({
          data: {
            id: ids[index],
            listingId: item.id,
            buyerId: buyer.id,
            sellerId: seller.id,
            lastMessageAt,
            createdAt: lastMessageAt,
            messages: {
              create: {
                senderId: buyer.id,
                clientMessageId: randomUUID(),
                body: `cuộc ${index}`,
                createdAt: lastMessageAt,
              },
            },
          },
        });
      }

      const pages: string[][] = [];
      let cursor: string | null = null;
      do {
        const page: Awaited<ReturnType<typeof threadsOf>> = await threadsOf(
          seller,
          `?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        );
        pages.push(page.items.map(({ id }) => id));
        cursor = page.nextCursor;
      } while (cursor && pages.length < 5);

      const expected = [...ids].reverse();
      expect(pages).toEqual([expected.slice(0, 3), expected.slice(3, 6), expected.slice(6)]);
    });

    // M3.10: chỉ đánh dấu tin của bên kia, tới mốc.
    it('marks only the other side up to the given message', async () => {
      const { seller, buyer, item } = await scenario();
      const thread = await open(buyer, item.id);
      const b1 = await send(buyer, thread.id, 'b1');
      const s1 = await send(seller, thread.id, 's1');
      const s2 = await send(seller, thread.id, 's2');
      const s3 = await send(seller, thread.id, 's3');
      const b2 = await send(buyer, thread.id, 'b2');
      expect([await unread(buyer), await unread(seller)]).toEqual([3, 2]);

      const response = await read(buyer, thread.id, s2.id).expect(200);
      expect(response.body).toEqual({ unreadCount: 1 });

      const rows = await prisma.resaleMessage.findMany({ where: { threadId: thread.id } });
      const readIds = rows.filter(({ readAt }) => readAt).map(({ id }) => id);
      expect(readIds.sort()).toEqual([s1.id, s2.id].sort());
      expect([b1.id, s3.id, b2.id].some((id) => readIds.includes(id))).toBe(false);
      expect([await unread(buyer), await unread(seller)]).toEqual([1, 2]);
      expect((await detail(buyer, thread.id)).unreadCount).toBe(1);
    });

    it('rejects a marker from another thread and sums unread over all threads', async () => {
      const { seller, buyer, item } = await scenario();
      const otherItem = await listing(seller);
      const a = await open(buyer, item.id);
      const b = await open(buyer, otherItem.id);
      await send(buyer, a.id, 'hỏi A');
      await send(buyer, b.id, 'hỏi B');
      await send(seller, a.id, 'đáp A1');
      await send(seller, a.id, 'đáp A2');
      const inB = await send(seller, b.id, 'đáp B');

      await read(buyer, a.id, inB.id).expect(404);
      expect(
        await prisma.resaleMessage.count({
          where: { threadId: { in: [a.id, b.id] }, readAt: { not: null } },
        }),
      ).toBe(0);
      expect(await unread(buyer)).toBe(3);
      const counts = (await threadsOf(buyer)).items.map(({ id, unreadCount }) => [id, unreadCount]);
      expect(Object.fromEntries(counts)).toEqual({ [a.id]: 2, [b.id]: 1 });

      await read(buyer, b.id, inB.id).expect(200);
      expect(await unread(buyer)).toBe(2);
      expect(await unread(seller)).toBe(2);
    });
  });

  // ---------------------------------------------------------------------------------- M3.7, sự kiện

  describe('events and notifications', () => {
    // Hai bên nhận resale.offer_updated khi trả lời và khi đề nghị tự đóng (§10).
    it('pushes offer updates to both sides on answer and auto close', async () => {
      const { seller, buyer, item } = await scenario();
      const card = await offer(buyer, item.id, 700_000);
      const clients = await Promise.all([buyer, seller].map(connect));
      const onOutsider = await connect(await actor());

      const expectUpdate = async (status: ResaleOfferStatus, trigger: () => Promise<unknown>) => {
        clients.forEach(({ received }) => received.splice(0));
        const arrived = clients.map(({ socket }) =>
          nextEvent(socket, ServerEvent.RESALE_OFFER_UPDATED),
        );
        await trigger();
        for (const payload of await Promise.all(arrived)) {
          expect(payload).toMatchObject({
            threadId: card.threadId,
            offer: { id: card.offer.id, status },
          });
        }
      };

      await expectUpdate('ACCEPTED', async () => {
        await answer(seller, card.offer.id, 'accept');
        await deliver('resale.offer_answered', [card.offer.id]);
      });
      // Chờ mọi lần phát ACCEPTED còn đang bay tới hết trước khi chờ lần CLOSED.
      await Promise.all(clients.map(flush));
      await expectUpdate('CLOSED', async () => {
        await changePrice(seller, item.id, 900_000).expect(200);
        await deliver('resale.offers_closed', [card.offer.id]);
      });
      await flush(onOutsider);
      expect(payloadsOf(onOutsider, ServerEvent.RESALE_OFFER_UPDATED)).toEqual([]);
    });

    // §10: người bán được báo khi có đề nghị, người mua khi được trả lời; giao lặp không tạo thêm.
    it('notifies the seller of an offer and the buyer of the answer exactly once', async () => {
      const { seller, buyer, item } = await scenario();
      const card = await offer(buyer, item.id, 700_000);
      const ids = [card.offer.id, card.threadId];
      await deliver('resale.offer_created', ids, 2);
      expect(await prisma.notification.findMany({ where: { userId: seller.id } })).toEqual([
        expect.objectContaining({
          type: 'resale.offer_created',
          data: expect.objectContaining({ threadId: card.threadId, amount: 700_000 }),
        }),
      ]);
      expect(await prisma.notification.count({ where: { userId: buyer.id } })).toBe(0);

      await answer(seller, card.offer.id, 'decline');
      await deliver('resale.offer_answered', ids, 2);
      expect(await prisma.notification.findMany({ where: { userId: buyer.id } })).toEqual([
        expect.objectContaining({
          type: 'resale.offer_answered',
          data: expect.objectContaining({ threadId: card.threadId, accepted: false }),
        }),
      ]);
      expect(await prisma.notification.count({ where: { userId: seller.id } })).toBe(1);
    });

    // M3.7: nội dung chat và câu kèm không vào audit, outbox, thông báo (§6.5).
    it('keeps message bodies and offer notes out of audit, outbox and notifications', async () => {
      const since = new Date(Date.now() - 1000);
      const { seller, buyer, item } = await scenario();
      const secret = `bi-mat-${randomUUID()}`;
      const note = `note-${randomUUID()}`.slice(0, 50);
      const thread = await open(buyer, item.id);
      await send(buyer, thread.id, `${secret}-hoi`);
      await send(seller, thread.id, `${secret}-dap`);
      const first = await offer(buyer, item.id, 700_000, note);
      await deliver('resale.offer_created', [first.offer.id, thread.id]);
      await answer(seller, first.offer.id, 'accept');
      await deliver('resale.offer_answered', [first.offer.id]);
      await changePrice(seller, item.id, 900_000).expect(200);
      await deliver('resale.offers_closed', [first.offer.id]);

      const where = { createdAt: { gte: since } };
      const audits = await prisma.auditLog.findMany({ where });
      const events = await prisma.outboxEvent.findMany({ where });
      const notifications = await prisma.notification.findMany({
        where: { userId: { in: [seller.id, buyer.id] } },
      });
      expect(events.length).toBeGreaterThan(0);
      expect(notifications.length).toBeGreaterThan(0);
      const traces = JSON.stringify([audits, events, notifications]);
      expect(traces).not.toContain(secret);
      expect(traces).not.toContain(note);
    });
  });
});
