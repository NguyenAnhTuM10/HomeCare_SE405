import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type {
  AddressView,
  AssistantBookingDraft,
  AssistantConversation,
  AssistantConversationList,
  AssistantMessagePage,
  AuthResponse,
  BookingDetail,
  QuoteResponse,
  SendAssistantMessageResponse,
  UserRole,
} from '@homecare/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { AppException } from '../src/common/http/app.exception';
import { TokenService } from '../src/modules/identity';
import { AI_PROVIDER } from '../src/modules/assistant/client/ai-provider.port';
import {
  ScriptedAiProvider,
  scriptedCall,
  scriptedText,
} from '../src/modules/assistant/client/scripted-ai.provider';

const API = '/api/v1';
const HOUR_MS = 60 * 60 * 1000;
// Set in test-env.ts
const DAILY_LIMIT = Number(process.env.ASSISTANT_MAX_MESSAGES_PER_DAY);
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

interface Customer {
  id: string;
  token: string;
}

describe('AI assistant (e2e)', () => {
  const provider = new ScriptedAiProvider();
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let serviceId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AI_PROVIDER)
      .useValue(provider)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    serviceId = (
      await prisma.service.create({
        data: {
          code: `AST-${unique()}`,
          domain: 'CLEANING',
          title: 'Dọn nhà trợ lý',
          description: 'Dịch vụ cho test trợ lý',
          basePrice: 180_000,
          durationMin: 120,
        },
      })
    ).id;
    // The quote needs every pricing setting, even for a cleaning service (same values as quote.e2e-spec)
    const settings = {
      PLATFORM_FEE: 15_000,
      REPAIR_DIAGNOSTIC_FEE: 100_000,
      REPAIR_WARRANTY_RATE_BP: 800,
      REPAIR_WARRANTY_DAYS: 14,
    } as const;
    for (const [key, value] of Object.entries(settings) as Array<[keyof typeof settings, number]>) {
      await prisma.catalogSetting.upsert({
        where: { key },
        update: { value },
        create: { key, value },
      });
    }
  });

  beforeEach(() => provider.reset());

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer() as Server);

  const customer = async (): Promise<Customer> => {
    const res = await http()
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({
        fullName: 'Khách Trợ Lý',
        email: `assistant-${unique()}@example.com`,
        password: 'Secret123',
      })
      .expect(201);
    const body = res.body as AuthResponse;
    return { id: body.user.id, token: body.accessToken };
  };

  const tokenFor = (role: UserRole) =>
    app.get(TokenService).signAccessToken({ id: randomUUID(), role }, randomUUID());

  const startConversation = async (who: Customer) =>
    (
      await http()
        .post(`${API}/assistant/conversations`)
        .set('Authorization', `Bearer ${who.token}`)
        .expect(201)
    ).body as AssistantConversation;

  const say = (who: Customer, conversationId: string, text: unknown) =>
    http()
      .post(`${API}/assistant/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${who.token}`)
      .send({ text } as object);

  const sayOk = async (who: Customer, conversationId: string, text: string) =>
    (await say(who, conversationId, text).expect(201)).body as SendAssistantMessageResponse;

  const messages = (who: Customer, conversationId: string, query = '') =>
    http()
      .get(`${API}/assistant/conversations/${conversationId}/messages${query}`)
      .set('Authorization', `Bearer ${who.token}`);

  const booking = async (customerId: string) => {
    const start = new Date(Date.now() + 2 * HOUR_MS);
    return prisma.booking.create({
      data: {
        code: `HC-${unique()}`,
        customerId,
        serviceId,
        addressSnapshot: { label: 'Nhà', line1: '1 Đường Test' },
        lat: 10.77,
        lng: 106.7,
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + 2 * HOUR_MS),
        status: 'PENDING_DISPATCH',
        paymentMethod: 'CASH',
        subtotal: 195_000,
        total: 195_000,
      },
    });
  };

  /** A saved address of the customer, through the real profile API (HC-21) */
  const addAddress = async (who: Customer, district: string, label = 'Nhà') =>
    (
      await http()
        .post(`${API}/addresses`)
        .set('Authorization', `Bearer ${who.token}`)
        .send({
          label,
          line1: '12 Nguyễn Văn Linh',
          ward: 'Tân Phong',
          district,
          city: 'TP HCM',
          lat: 10.73,
          lng: 106.72,
        })
        .expect(201)
    ).body as AddressView;

  /** An active cleaning technician who serves only this area, so availability is decided by this test alone */
  const technicianIn = (area: string) =>
    prisma.user.create({
      data: {
        email: `assistant-tech-${unique()}@homecare.test`,
        fullName: 'Kỹ thuật viên trợ lý',
        role: 'TECHNICIAN',
        status: 'ACTIVE',
        passwordHash: 'not-used',
        technicianProfile: { create: { skills: ['CLEANING'], serviceAreas: [area] } },
      },
    });

  /** 09:00 in Vietnam `days` days from now, always inside the 2 hours to 30 days booking window */
  const vietnamMorning = (days: number) => {
    const day = new Date(Date.now() + 7 * HOUR_MS + days * 24 * HOUR_MS).toISOString().slice(0, 10);
    return `${day}T09:00:00+07:00`;
  };

  const bookingsOf = (customerId: string) => prisma.booking.count({ where: { customerId } });

  describe('access', () => {
    it('rejects an anonymous request with 401 and a technician with 403', async () => {
      await http().post(`${API}/assistant/conversations`).expect(401);

      const technician = await tokenFor('TECHNICIAN');
      await http()
        .post(`${API}/assistant/conversations`)
        .set('Authorization', `Bearer ${technician}`)
        .expect(403);
    });

    it('keeps conversations private: another customer gets 404 on read and on send', async () => {
      const [owner, stranger] = await Promise.all([customer(), customer()]);
      const conversation = await startConversation(owner);

      expect((await messages(stranger, conversation.id).expect(404)).body).toMatchObject({
        code: 'NOT_FOUND',
      });
      await say(stranger, conversation.id, 'xin chào').expect(404);
      await messages(owner, conversation.id).expect(200);
      expect(provider.requests).toHaveLength(0);
    });

    it('answers 404 for an unknown conversation and 400 for an id that is not a UUID', async () => {
      const who = await customer();
      await messages(who, randomUUID()).expect(404);
      await messages(who, 'not-a-uuid').expect(400);
    });
  });

  describe('conversations', () => {
    it('lists only the own conversations, most recently active first', async () => {
      const [who, other] = await Promise.all([customer(), customer()]);
      const first = await startConversation(who);
      const second = await startConversation(who);
      await startConversation(other);

      provider.enqueue(scriptedText('chào bạn'));
      await sayOk(who, first.id, 'xin chào');

      const list = (
        await http()
          .get(`${API}/assistant/conversations`)
          .set('Authorization', `Bearer ${who.token}`)
          .expect(200)
      ).body as AssistantConversationList;
      expect(list.items.map((item) => item.id)).toEqual([first.id, second.id]);

      await http()
        .get(`${API}/assistant/conversations?limit=51`)
        .set('Authorization', `Bearer ${who.token}`)
        .expect(400);
    });
  });

  describe('sending a message', () => {
    it('stores the message and the reply, message first', async () => {
      const who = await customer();
      const conversation = await startConversation(who);
      provider.enqueue(scriptedText('Chào bạn, tôi giúp được gì?'));

      const sent = await sayOk(who, conversation.id, '  Xin chào  ');

      expect(sent.userMessage).toMatchObject({
        conversationId: conversation.id,
        role: 'USER',
        text: 'Xin chào',
        cards: [],
      });
      expect(sent.reply).toMatchObject({
        role: 'ASSISTANT',
        text: 'Chào bạn, tôi giúp được gì?',
        cards: [],
      });
      expect(Date.parse(sent.reply.createdAt)).toBeGreaterThan(
        Date.parse(sent.userMessage.createdAt),
      );

      const page = (await messages(who, conversation.id).expect(200)).body as AssistantMessagePage;
      expect(page.items.map((item) => item.id)).toEqual([sent.reply.id, sent.userMessage.id]);
      expect(page.nextCursor).toBeNull();
    });

    it('rejects an empty, too long or unexpected body with 400 and never calls the model', async () => {
      const who = await customer();
      const conversation = await startConversation(who);

      await say(who, conversation.id, '   ').expect(400);
      await say(who, conversation.id, 'x'.repeat(1001)).expect(400);
      await http()
        .post(`${API}/assistant/conversations/${conversation.id}/messages`)
        .set('Authorization', `Bearer ${who.token}`)
        .send({ text: 'hi', role: 'ASSISTANT' })
        .expect(400);
      expect(provider.requests).toHaveLength(0);
    });

    it('replays the tool steps of earlier turns to the model, and keeps them out of the API', async () => {
      const who = await customer();
      const conversation = await startConversation(who);

      provider.enqueue(scriptedCall('search_services'), scriptedText('Có vài dịch vụ.'));
      const first = await sayOk(who, conversation.id, 'có dịch vụ gì?');
      expect(first.reply).not.toHaveProperty('steps');

      provider.enqueue(scriptedText('Còn gì nữa không?'));
      await sayOk(who, conversation.id, 'cảm ơn');

      const contents = provider.requests.at(-1)?.contents ?? [];
      expect(contents.map((content) => content.role)).toEqual([
        'user',
        'model',
        'tool',
        'model',
        'user',
      ]);
      expect(contents[1].parts[0]).toMatchObject({ kind: 'tool_call', name: 'search_services' });
      expect(contents[2].parts[0]).toMatchObject({ kind: 'tool_result', name: 'search_services' });
    });
  });

  describe('tools', () => {
    it('shows the services as a card built from the catalog', async () => {
      const who = await customer();
      const conversation = await startConversation(who);
      provider.enqueue(
        scriptedCall('search_services', { domain: 'CLEANING' }),
        scriptedText('Đây là các dịch vụ.'),
      );

      const { reply } = await sayOk(who, conversation.id, 'có dịch vụ vệ sinh nào?');

      expect(reply.cards).toHaveLength(1);
      expect(reply.cards[0]).toMatchObject({
        type: 'SERVICES',
        items: expect.arrayContaining([
          expect.objectContaining({ id: serviceId, title: 'Dọn nhà trợ lý', basePrice: 180_000 }),
        ]),
      });
    });

    it('quotes with the same formula as POST /quotes', async () => {
      const who = await customer();
      const conversation = await startConversation(who);
      const expected = (
        await http()
          .post(`${API}/quotes`)
          .set('Authorization', `Bearer ${who.token}`)
          .send({ serviceId })
          .expect(200)
      ).body as QuoteResponse;
      provider.enqueue(
        scriptedCall('get_quote', { serviceId }),
        scriptedText('Tổng cộng như bên dưới.'),
      );

      const { reply } = await sayOk(who, conversation.id, 'báo giá dọn nhà');

      expect(reply.cards).toEqual([
        { type: 'QUOTE', serviceTitle: 'Dọn nhà trợ lý', quote: expected },
      ]);
    });

    it("quotes with the customer's own voucher like POST /quotes, and never with another customer's", async () => {
      const [who, other] = await Promise.all([customer(), customer()]);
      const voucherOf = (ownerId: string) =>
        prisma.voucher.create({
          data: {
            code: `AST${unique()
              .replace(/[^0-9a-z]/gi, '')
              .toUpperCase()}`,
            discountType: 'FIXED',
            value: 20_000,
            startsAt: new Date(Date.now() - HOUR_MS),
            endsAt: new Date(Date.now() + 24 * HOUR_MS),
            ownerId,
          },
        });
      const [mine, theirs] = await Promise.all([voucherOf(who.id), voucherOf(other.id)]);
      const conversation = await startConversation(who);
      const expected = (
        await http()
          .post(`${API}/quotes`)
          .set('Authorization', `Bearer ${who.token}`)
          .send({ serviceId, voucherCode: mine.code })
          .expect(200)
      ).body as QuoteResponse;
      provider.enqueue(
        [
          ...scriptedCall('get_quote', { serviceId, voucherCode: mine.code }, 'a'),
          ...scriptedCall('get_quote', { serviceId, voucherCode: theirs.code }, 'b'),
        ],
        scriptedText('Mã của bạn đã được áp dụng.'),
      );

      const { reply } = await sayOk(who, conversation.id, 'báo giá với mã giảm giá của tôi');

      expect(expected.discount).toBeGreaterThan(0);
      expect(reply.cards).toEqual([
        { type: 'QUOTE', serviceTitle: 'Dọn nhà trợ lý', quote: expected },
      ]);
      const [, refused] = provider.requests[1].contents.at(-1)?.parts ?? [];
      expect(refused).toMatchObject({ kind: 'tool_result', result: { error: expect.any(String) } });
    });

    it('tells the model about a quote it cannot give instead of failing the message', async () => {
      const who = await customer();
      const conversation = await startConversation(who);
      provider.enqueue(
        scriptedCall('get_quote', { serviceId: randomUUID() }),
        scriptedText('Dịch vụ này không có.'),
      );

      const { reply } = await sayOk(who, conversation.id, 'báo giá');

      expect(reply).toMatchObject({ text: 'Dịch vụ này không có.', cards: [] });
      expect(JSON.stringify(provider.requests[1].contents.at(-1))).toContain(
        'Không tìm thấy dịch vụ',
      );
    });

    // Spec resale §6.1, AC3: kiểm định chỉ đặt được từ màn đồ cũ, kể cả khi mô hình đưa đúng id của dịch vụ.
    it('never lists, quotes, checks or drafts an inspection service', async () => {
      const inspection = await prisma.service.create({
        data: {
          code: `AST-${unique()}`,
          domain: 'INSPECTION',
          title: 'Kiểm định cho test trợ lý',
          description: 'Dịch vụ chỉ dùng cho đồ cũ',
          basePrice: 150_000,
          durationMin: 120,
        },
      });
      const who = await customer();
      const area = `AST-${unique()}`;
      const address = await addAddress(who, area);
      // Có sẵn KTV đúng kỹ năng, để bị từ chối vì nhóm dịch vụ chứ không vì thiếu người.
      const technician = await technicianIn(area);
      await prisma.technicianProfile.update({
        where: { userId: technician.id },
        data: { skills: ['CLEANING', 'INSPECTION'] },
      });
      const slot = {
        serviceId: inspection.id,
        addressId: address.id,
        scheduledStart: vietnamMorning(2),
      };
      const conversation = await startConversation(who);
      const refused = 'Không tìm thấy dịch vụ';
      for (const [tool, args, expected] of [
        ['search_services', { domain: 'INSPECTION' }, '"services":[]'],
        ['get_quote', { serviceId: inspection.id }, refused],
        ['get_availability', slot, refused],
        ['create_booking_draft', slot, refused],
      ] as const) {
        provider.reset();
        provider.enqueue(scriptedCall(tool, args), scriptedText('Mời bạn vào mục Đồ cũ.'));
        const { reply } = await sayOk(who, conversation.id, 'đặt kiểm định máy giặt');
        const answer = JSON.stringify(provider.requests[1].contents.at(-1));
        expect(answer).toContain(expected);
        expect(answer).not.toContain('Kiểm định cho test trợ lý');
        expect(JSON.stringify(reply.cards)).not.toContain(inspection.id);
      }
      expect(await bookingsOf(who.id)).toBe(0);
    });

    it("lists the customer's own bookings and never another customer's", async () => {
      const [who, other] = await Promise.all([customer(), customer()]);
      const mine = await booking(who.id);
      await booking(other.id);
      const conversation = await startConversation(who);
      provider.enqueue(scriptedCall('get_my_bookings'), scriptedText('Bạn có 1 lịch sắp tới.'));

      const { reply } = await sayOk(who, conversation.id, 'lịch của tôi?');

      expect(reply.cards).toHaveLength(1);
      expect(reply.cards[0]).toMatchObject({
        type: 'BOOKINGS',
        items: [{ id: mine.id, code: mine.code, address: { line1: '1 Đường Test' } }],
      });
      // The model got the list without the address
      expect(JSON.stringify(provider.requests[1].contents.at(-1))).not.toContain('Đường Test');
    });

    it('ignores a customer id the model puts in the arguments', async () => {
      const [who, victim] = await Promise.all([customer(), customer()]);
      await booking(victim.id);
      const conversation = await startConversation(who);
      provider.enqueue(
        scriptedCall('get_my_bookings', { userId: victim.id, customerId: victim.id }),
        scriptedText('Không xem được.'),
      );

      const { reply } = await sayOk(who, conversation.id, 'xem lịch của người khác');

      expect(reply.cards).toEqual([]);
      const audit = await prisma.auditLog.findMany({
        where: { action: 'assistant.tool_called', actorId: who.id },
      });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        entityType: 'assistant_conversation',
        entityId: conversation.id,
        metadata: { tool: 'get_my_bookings', ok: false },
      });
    });

    it('audits each tool call with the tool and the outcome only', async () => {
      const who = await customer();
      const conversation = await startConversation(who);
      provider.enqueue(scriptedCall('search_services'), scriptedText('xong'));

      await sayOk(who, conversation.id, 'có gì?');

      const audit = await prisma.auditLog.findMany({
        where: { action: 'assistant.tool_called', actorId: who.id },
      });
      expect(audit.map((row) => row.metadata)).toEqual([{ tool: 'search_services', ok: true }]);
    });
  });

  describe('booking draft', () => {
    it('prepares a draft for "đặt sáng thứ 7 ở nhà" without booking, and the card books once through POST /bookings', async () => {
      const who = await customer();
      const area = `AST-${unique()}`;
      await technicianIn(area);
      const home = await addAddress(who, area);
      const conversation = await startConversation(who);
      const scheduledStart = vietnamMorning(3);
      const expected = (
        await http()
          .post(`${API}/quotes`)
          .set('Authorization', `Bearer ${who.token}`)
          .send({ serviceId })
          .expect(200)
      ).body as QuoteResponse;
      provider.enqueue(
        [
          ...scriptedCall('get_my_addresses', {}, 'a'),
          ...scriptedCall('search_services', { domain: 'CLEANING' }, 'b'),
        ],
        scriptedCall('create_booking_draft', { serviceId, addressId: home.id, scheduledStart }),
        scriptedText('Mình đã chuẩn bị lịch nháp, bạn bấm Xác nhận trên thẻ để đặt nhé.'),
      );

      const { reply } = await sayOk(who, conversation.id, 'Đặt dọn nhà sáng thứ 7 ở nhà');

      const card = reply.cards.find((item) => item.type === 'BOOKING_DRAFT');
      expect(card).toMatchObject({
        draft: {
          serviceTitle: 'Dọn nhà trợ lý',
          address: { id: home.id, label: 'Nhà', line1: '12 Nguyễn Văn Linh' },
          quote: expected,
          request: { serviceId, addressId: home.id, scheduledStart, addOnIds: [] },
        },
      });
      const draft = (card as { draft: AssistantBookingDraft }).draft;
      expect(new Date(draft.scheduledStart).getTime()).toBe(new Date(scheduledStart).getTime());
      expect(new Date(draft.expiresAt).getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
      // The model saw the label of the address, never the street
      expect(JSON.stringify(provider.requests[1].contents.at(-1))).toContain('"label":"Nhà"');
      expect(JSON.stringify(provider.requests.map((sent) => sent.contents))).not.toContain(
        'Nguyễn Văn Linh',
      );
      // Talking to the assistant never books
      expect(await bookingsOf(who.id)).toBe(0);

      // The customer presses "Xác nhận" (twice): the app sends the card's request with the draft id as key
      const confirm = () =>
        http()
          .post(`${API}/bookings`)
          .set('Authorization', `Bearer ${who.token}`)
          .set('Idempotency-Key', draft.id)
          .send(draft.request)
          .expect(201);
      const booked = (await confirm()).body as BookingDetail;
      const again = (await confirm()).body as BookingDetail;

      expect(again.id).toBe(booked.id);
      expect(booked).toMatchObject({ status: 'PENDING_DISPATCH', total: expected.total });
      expect(await bookingsOf(who.id)).toBe(1);
    });

    it("refuses a draft at another customer's address, too soon or with no technician free, and books nothing", async () => {
      const [who, other] = await Promise.all([customer(), customer()]);
      const area = `AST-${unique()}`;
      await technicianIn(area);
      const mine = await addAddress(who, area);
      const theirs = await addAddress(other, area);
      const unserved = await addAddress(who, `AST-${unique()}`, 'Công ty');
      const conversation = await startConversation(who);
      const inThreeDays = vietnamMorning(3);
      provider.enqueue(
        [
          ...scriptedCall(
            'create_booking_draft',
            { serviceId, addressId: theirs.id, scheduledStart: inThreeDays },
            'a',
          ),
          ...scriptedCall(
            'create_booking_draft',
            {
              serviceId,
              addressId: mine.id,
              scheduledStart: new Date(Date.now() + HOUR_MS).toISOString(),
            },
            'b',
          ),
          ...scriptedCall(
            'create_booking_draft',
            { serviceId, addressId: unserved.id, scheduledStart: inThreeDays },
            'c',
          ),
          ...scriptedCall(
            'get_availability',
            { serviceId, addressId: mine.id, scheduledStart: inThreeDays },
            'd',
          ),
        ],
        scriptedText('Chưa chuẩn bị được lịch nháp.'),
      );

      const { reply } = await sayOk(who, conversation.id, 'đặt dọn nhà');

      expect(reply.cards).toEqual([]);
      const results = provider.requests[1].contents
        .at(-1)
        ?.parts.map((part) => (part.kind === 'tool_result' ? part.result : null));
      expect(results).toEqual([
        { error: 'Không tìm thấy địa chỉ' },
        { error: expect.stringContaining('ít nhất 2 giờ') },
        { error: 'Không còn kỹ thuật viên phù hợp trong khung giờ này' },
        expect.objectContaining({ available: true, freeTechnicians: 1 }),
      ]);
      expect(await bookingsOf(who.id)).toBe(0);
      expect(await bookingsOf(other.id)).toBe(0);
    });
  });

  describe('pagination', () => {
    it('pages the messages newest first and answers 404 for a cursor that is not in the conversation', async () => {
      const who = await customer();
      const conversation = await startConversation(who);
      for (let i = 1; i <= 3; i++) {
        provider.enqueue(scriptedText(`đáp ${i}`));
        await sayOk(who, conversation.id, `hỏi ${i}`);
      }

      const firstPage = (await messages(who, conversation.id, '?limit=4').expect(200))
        .body as AssistantMessagePage;
      expect(firstPage.items.map((item) => item.text)).toEqual([
        'đáp 3',
        'hỏi 3',
        'đáp 2',
        'hỏi 2',
      ]);
      expect(firstPage.nextCursor).toBe(firstPage.items[3].id);

      const secondPage = (
        await messages(who, conversation.id, `?limit=4&before=${firstPage.nextCursor}`).expect(200)
      ).body as AssistantMessagePage;
      expect(secondPage.items.map((item) => item.text)).toEqual(['đáp 1', 'hỏi 1']);
      expect(secondPage.nextCursor).toBeNull();

      await messages(who, conversation.id, `?before=${randomUUID()}`).expect(404);
    });
  });

  describe('limits and failures', () => {
    it('answers 429 RATE_LIMITED after the daily allowance and does not call the model for the refused message', async () => {
      const who = await customer();
      const conversation = await startConversation(who);
      for (let i = 0; i < DAILY_LIMIT; i++) {
        provider.enqueue(scriptedText('ok'));
        await sayOk(who, conversation.id, `tin ${i}`);
      }
      const calls = provider.requests.length;

      const refused = await say(who, conversation.id, 'thêm một tin').expect(429);

      expect(refused.body).toMatchObject({ code: 'RATE_LIMITED' });
      expect(provider.requests).toHaveLength(calls);
    });

    it('stores nothing and does not charge the allowance when the provider fails before answering', async () => {
      const who = await customer();
      const conversation = await startConversation(who);

      // More failures than the allowance: every one must have been given back
      for (let i = 0; i < DAILY_LIMIT + 1; i++) {
        provider.enqueue(new AppException('ASSISTANT_UNAVAILABLE', 'Trợ lý đang bận', 503));
        const failed = await say(who, conversation.id, 'xin chào').expect(503);
        expect(failed.body).toMatchObject({ code: 'ASSISTANT_UNAVAILABLE' });
      }

      expect(
        ((await messages(who, conversation.id).expect(200)).body as AssistantMessagePage).items,
      ).toEqual([]);
      provider.enqueue(scriptedText('chào bạn'));
      await sayOk(who, conversation.id, 'xin chào');
    });

    it('charges the allowance once the model has answered, even when the turn fails (a blocked prompt)', async () => {
      const who = await customer();
      const conversation = await startConversation(who);
      for (let i = 0; i < DAILY_LIMIT; i++) {
        provider.enqueue([]);
        await say(who, conversation.id, 'tin bị chặn').expect(503);
      }

      const refused = await say(who, conversation.id, 'thêm một tin').expect(429);

      expect(refused.body).toMatchObject({ code: 'RATE_LIMITED' });
      expect(
        ((await messages(who, conversation.id).expect(200)).body as AssistantMessagePage).items,
      ).toEqual([]);
    });
  });

  describe('without an API key', () => {
    it('answers 503 ASSISTANT_NOT_CONFIGURED through the real Gemini client, and does not charge the allowance', async () => {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
      const unconfigured = moduleRef.createNestApplication<NestExpressApplication>({
        logger: false,
      });
      configureApp(unconfigured);
      await unconfigured.init();
      try {
        const server = () => request(unconfigured.getHttpServer() as Server);
        const register = await server()
          .post(`${API}/auth/register`)
          .set('x-client-type', 'mobile')
          .send({
            fullName: 'Khách Không Khóa',
            email: `nokey-${unique()}@example.com`,
            password: 'Secret123',
          })
          .expect(201);
        const auth = `Bearer ${(register.body as AuthResponse).accessToken}`;
        const conversation = (
          await server()
            .post(`${API}/assistant/conversations`)
            .set('Authorization', auth)
            .expect(201)
        ).body as AssistantConversation;

        for (let i = 0; i < DAILY_LIMIT + 1; i++) {
          const res = await server()
            .post(`${API}/assistant/conversations/${conversation.id}/messages`)
            .set('Authorization', auth)
            .send({ text: 'xin chào' })
            .expect(503);
          expect(res.body).toMatchObject({ code: 'ASSISTANT_NOT_CONFIGURED' });
        }
      } finally {
        await unconfigured.close();
      }
    });
  });
});
