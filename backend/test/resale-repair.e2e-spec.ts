/**
 * Layer e2e: sửa cho đạt chuẩn trong lượt kiểm định (spec resale §6.2, §6.4, §7, AC15–AC18).
 * Đi qua HTTP thật từng bước; kho ảnh là bản giả trong bộ nhớ, outbox và job được giao bằng tay.
 */
import { randomInt, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import {
  adminResaleListingDetailSchema,
  signVnpParams,
  type CreatePaymentResponse,
  type InspectionAnswer,
  type ResaleListing,
  type ResaleMarketDetail,
  type TechnicianInspection,
  type UserRole,
} from '@homecare/shared';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Job, Queue } from 'bullmq';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import {
  catalogSettings,
  checklistTemplates,
  inspectionRepairItems,
  services,
} from '../src/common/bootstrap/catalog-data';
import { AppConfig } from '../src/common/config/app-config';
import { OutboxRelay } from '../src/common/outbox/outbox.relay';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { getQueueToken, jobIdOf, WorkerHost } from '../src/infra/queue';
import { StorageService } from '../src/infra/storage';
import { RepairQuoteService } from '../src/modules/booking';
import { TokenService } from '../src/modules/identity';
import { NotificationDispatcher } from '../src/modules/notifications/processor/notification.dispatcher';
import { REPAIR_QUOTE_EXPIRY } from '../src/modules/resale/processor/repair-quote-expiry.job';
import { RepairQuoteExpiryProcessor } from '../src/modules/resale/processor/repair-quote-expiry.processor';
import { WorkerModule } from '../src/worker.module';

const API = '/api/v1';
const LISTINGS = '/resale/my/listings';
const DAY = 86_400_000;
// Hạng mục mặc định của máy giặt trong các ca: khung 200.000–450.000, chọn đúng số của brief.
const PUMP = { code: 'washer.drain-pump', price: 300_000 };
const PUMP_TITLE = 'Bơm xả';
// Số tiền theo brief: chưa sửa (G=150.000), đã duyệt (G=450.000), đạt thì thêm phí đăng tin 10.000.
const UNREPAIRED = { subtotal: 150_000, platformFee: 15_000, discount: 0, total: 165_000 };
const APPROVED = { subtotal: 450_000, platformFee: 15_000, discount: 0, total: 465_000 };
const PASSED = { subtotal: 450_000, platformFee: 25_000, discount: 0, total: 475_000 };

interface Actor {
  id: string;
  token: string;
}
type Answers = Record<string, InspectionAnswer>;

describe('Resale repair during inspection (e2e)', () => {
  let app: NestExpressApplication;
  let worker: TestingModule;
  let http: Server;
  let prisma: PrismaService;
  const objects = new Map<string, Buffer>();
  const quoteIds: string[] = [];
  // §6.7: cho phép giữ lời gọi kho để chen thay đổi vào giữa lúc kiểm ảnh và lúc ghi.
  let onHead: ((key: string) => Promise<void>) | undefined;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue({
        head: async (key: string) => {
          if (onHead) await onHead(key);
          const bytes = objects.get(key);
          return bytes ? { size: bytes.length, contentType: 'image/jpeg' } : null;
        },
        read: async (key: string) => {
          const bytes = objects.get(key);
          if (!bytes) throw new Error('Thiếu ảnh fixture');
          return bytes;
        },
        signUpload: () => 'a'.repeat(64),
        assertUploadSignature: () => undefined,
        putOnce: async (key: string, _type: string, bytes: Buffer) => {
          if (objects.has(key)) throw new Error('Trùng khóa ảnh');
          objects.set(key, bytes);
        },
      })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);

    for (const key of Object.keys(catalogSettings) as (keyof typeof catalogSettings)[]) {
      const value = catalogSettings[key];
      await prisma.catalogSetting.upsert({
        where: { key },
        create: { key, value },
        update: { value },
      });
    }
    for (const entry of services.filter(({ domain }) => domain === 'INSPECTION')) {
      const { code, ...data } = entry;
      const service = await prisma.service.upsert({
        where: { code },
        create: { code, ...data },
        update: { ...data, isActive: true },
      });
      const template = checklistTemplates.find(({ serviceCode }) => serviceCode === code);
      if (!template) throw new Error('Thiếu mẫu phiếu kiểm định cho fixture');
      await prisma.checklistTemplate.upsert({
        where: { serviceId_version: { serviceId: service.id, version: 1 } },
        create: { serviceId: service.id, version: 1, items: { create: template.items } },
        update: {},
      });
    }
    // Khung giá kiểm định cùng nguồn với seed; thêm một hạng mục sửa nhà để thử sai loại.
    for (const item of [
      ...inspectionRepairItems,
      { code: 'tap', title: 'Thay vòi nước', minimum: 80_000, maximum: 350_000 },
    ]) {
      await prisma.repairItem.upsert({ where: { code: item.code }, create: item, update: item });
    }

    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(WorkerHost)
      .useValue({})
      .compile();
    worker.useLogger(false);
    await worker.init();
    worker.get(OutboxRelay).onApplicationShutdown();
    worker.get(NotificationDispatcher).onApplicationShutdown();
  });

  afterAll(async () => {
    if (worker) {
      const queue = worker.get<Queue>(getQueueToken(REPAIR_QUOTE_EXPIRY.queueName));
      for (const id of quoteIds) await queue.remove(jobIdOf(REPAIR_QUOTE_EXPIRY.name, id));
    }
    await worker?.close();
    await app?.close();
  });

  async function actor(
    role: UserRole,
    skills: ('INSPECTION' | 'REPAIR')[] = [],
    area = 'Quận kiểm thử',
  ): Promise<Actor> {
    const user = await prisma.user.create({
      data: {
        email: `m7-${randomUUID()}@example.com`,
        fullName: 'Người dùng kiểm thử sửa đồ cũ',
        passwordHash: 'not-used',
        role,
        ...(role === 'TECHNICIAN'
          ? {
              technicianCode: `TECH-${randomUUID()}`,
              technicianProfile: { create: { skills, serviceAreas: [area], isOnline: true } },
            }
          : {}),
      },
    });
    return {
      id: user.id,
      token: await app.get(TokenService).signAccessToken({ id: user.id, role }, randomUUID()),
    };
  }

  const call = (who: Actor, method: 'get' | 'post', path: string) =>
    request(http)
      [method](API + path)
      .set('Authorization', `Bearer ${who.token}`);
  const postWithKey = (who: Actor, path: string, body: object, key: string = randomUUID()) =>
    call(who, 'post', path).set('Idempotency-Key', key).send(body);
  const png = () =>
    sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } })
      .png()
      .toBuffer();
  const getBooking = (id: string) => prisma.booking.findUniqueOrThrow({ where: { id } });
  const money = async (id: string) => {
    const { subtotal, platformFee, discount, total } = await getBooking(id);
    return { subtotal, platformFee, discount, total };
  };
  const getReport = (bookingId: string) =>
    prisma.resaleInspection.findUniqueOrThrow({ where: { bookingId } });
  const quoteRows = (bookingId: string) =>
    prisma.repairQuote.findMany({ where: { bookingId }, orderBy: { createdAt: 'asc' } });
  const deliver = async (aggregateId: string, type: string) => {
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId, type },
      orderBy: { createdAt: 'desc' },
    });
    await worker.get(EventEmitter2).emitAsync(type, event.payload, { eventId: event.id });
  };

  async function scenario(category: 'WASHER' | 'FRIDGE' = 'WASHER') {
    const seller = await actor('CUSTOMER');
    await prisma.user.update({
      where: { id: seller.id },
      data: { phone: `09${randomInt(10_000_000, 100_000_000)}` },
    });
    const photoKey = `resale/listings/${seller.id}/${randomUUID()}.jpg`;
    objects.set(photoKey, Buffer.from('ảnh fixture'));
    const created = await call(seller, 'post', LISTINGS)
      .send({ category, brand: 'LG', model: 'M7-1', hasInvoice: false, photoKeys: [photoKey] })
      .expect(201);
    const area = `M7-${randomUUID()}`;
    const address = await prisma.address.create({
      data: {
        userId: seller.id,
        label: 'Nhà',
        line1: 'Số 7 đường kiểm thử',
        ward: 'Phường 1',
        district: area,
        city: 'TP.HCM',
        lat: 10.78,
        lng: 106.7,
      },
    });
    return { seller, listing: created.body as ResaleListing, address, area };
  }

  // Đặt lịch, điều phối bằng sự kiện thật rồi cho KTV đi tới ARRIVED và bắt đầu làm.
  async function visit(options: { category?: 'WASHER' | 'FRIDGE'; voucherCode?: string } = {}) {
    const s = await scenario(options.category);
    const tech = await actor('TECHNICIAN', ['INSPECTION'], s.area);
    const booked = await postWithKey(s.seller, `${LISTINGS}/${s.listing.id}/inspections`, {
      addressId: s.address.id,
      scheduledStart: new Date(Date.now() + 2.5 * 3_600_000).toISOString(),
      voucherCode: options.voucherCode,
    }).expect(201);
    const { bookingId } = booked.body as { bookingId: string };
    await deliver(bookingId, 'booking.created');
    const job = `/technician/jobs/${bookingId}`;
    const status = (to: string) =>
      request(http)
        .put(API + job + '/status')
        .auth(tech.token, { type: 'bearer' })
        .send({ to })
        .expect(200);
    await status('ASSIGNED');
    await status('EN_ROUTE');
    await call(tech, 'post', job + '/location')
      .send({ lat: 10.78, lng: 106.7, accuracy: 150, recordedAt: new Date().toISOString() })
      .expect(201);
    await status('ARRIVED');
    await status('IN_PROGRESS');
    return { ...s, tech, bookingId, job, inspection: `/resale/inspections/${bookingId}` };
  }
  type Visit = Awaited<ReturnType<typeof visit>>;

  const detail = async (v: Visit) =>
    (await call(v.tech, 'get', v.inspection).expect(200)).body as TechnicianInspection;
  const inspectionPhoto = async (v: Visit) =>
    (
      (
        await call(v.tech, 'post', v.inspection + '/photos')
          .attach('photo', await png(), 'photo.png')
          .expect(201)
      ).body as { photoKey: string }
    ).photoKey;
  const answer = (code: string, value: InspectionAnswer) => ({
    code,
    answer: value,
    ...(value === 'OK' ? {} : { note: `Ghi chú ${code}` }),
  });

  async function submit(v: Visit, answers: Answers = {}) {
    const { checklist } = await detail(v);
    const serialRead = (answers['identity.serial'] ?? 'OK') === 'OK';
    const response = await postWithKey(v.tech, v.inspection + '/report', {
      results: checklist.map(({ code }) => answer(code, answers[code] ?? 'OK')),
      ...(serialRead ? { serial: `M7-${v.bookingId}` } : {}),
      labelPhotoKey: await inspectionPhoto(v),
    }).expect(201);
    return response.body as { grade: string; total: number };
  }
  const BROKEN: Answers = { 'operation.spin': 'DEFECT' };

  // Lần hai chỉ gồm mục safety. và operation. của mẫu đã chốt (§6.2 "Sau khi duyệt").
  async function recheckBody(v: Visit, answers: Answers = {}) {
    const { checklist } = await detail(v);
    return {
      results: checklist
        .filter(({ code }) => code.startsWith('safety.') || code.startsWith('operation.'))
        .map(({ code }) => answer(code, answers[code] ?? 'OK')),
      photoKeys: [await inspectionPhoto(v)],
    };
  }
  const recheck = (v: Visit, body: object, who: Actor = v.tech, key: string = randomUUID()) =>
    postWithKey(who, v.inspection + '/recheck', body, key);

  // Gửi báo giá với ảnh đặt thẳng vào kho, để các ca bị từ chối chỉ kiểm luật của lệnh báo giá.
  function propose(v: Visit, lines: { code: string; price: number }[] = [PUMP], who = v.tech) {
    const photoId = randomUUID();
    objects.set(`quotes/${v.bookingId}/${who.id}/${photoId}`, Buffer.from('ảnh lỗi'));
    return postWithKey(who, `/bookings/${v.bookingId}/quotes`, {
      lines,
      note: 'Bơm xả hỏng',
      photos: [photoId],
    });
  }
  async function quoted(v: Visit) {
    const response = await propose(v).expect(201);
    const { id } = response.body as { id: string };
    quoteIds.push(id);
    return id;
  }
  const decide = (v: Visit, quoteId: string, approved: boolean) =>
    postWithKey(v.seller, `/bookings/${v.bookingId}/quotes/${quoteId}/decision`, { approved });
  async function approved(answers: Answers = BROKEN) {
    const v = await visit();
    await submit(v, answers);
    const quoteId = await quoted(v);
    await decide(v, quoteId, true).expect(200);
    return { v, quoteId };
  }

  async function workPhotos(v: Visit) {
    const image = await png();
    const keys: string[] = [];
    for (const phase of ['before', 'after']) {
      const issued = await call(v.tech, 'post', v.job + '/report/photos')
        .send({ phase })
        .expect(201);
      const { uploadUrl, objectKey } = issued.body as { uploadUrl: string; objectKey: string };
      await request(http)
        .put(API + uploadUrl)
        .auth(v.tech.token, { type: 'bearer' })
        .attach('photo', image, 'work.png')
        .expect(204);
      keys.push(objectKey);
    }
    return {
      beforePhotoKey: keys[0],
      afterPhotoKey: keys[1],
      checkedItems: ['scope', 'result', 'cleanup'],
    };
  }
  const workDone = (v: Visit, body: object) => call(v.tech, 'post', v.job + '/report').send(body);

  // §6.4: thu tiền mặt hoặc IPN ký như cổng thật, rồi kiểm sổ cái KTV theo E = 80% của G.
  async function payAndComplete(
    v: Visit,
    method: 'cash' | 'gateway',
    total: number,
    earning: number,
  ) {
    await workDone(v, await workPhotos(v)).expect(201);
    if (method === 'cash') {
      const cash = await postWithKey(v.tech, '/payments/cash/collected', {
        bookingId: v.bookingId,
      }).expect(201);
      expect(cash.body).toMatchObject({ amount: total });
      const { paymentId } = cash.body as { paymentId: string };
      expect(await prisma.technicianLedgerEntry.findMany({ where: { paymentId } })).toEqual([
        expect.objectContaining({
          kind: 'CASH_SETTLEMENT',
          amount: earning - total,
          technicianId: v.tech.id,
        }),
      ]);
    } else {
      const created = await postWithKey(v.seller, '/payments', {
        bookingId: v.bookingId,
        returnTo: 'MOBILE',
      }).expect(201);
      const payment = created.body as CreatePaymentResponse;
      expect(payment).toMatchObject({ amount: total, status: 'PENDING' });
      const checkout = new URL(payment.paymentUrl).searchParams;
      const params = {
        vnp_TmnCode: checkout.get('vnp_TmnCode')!,
        vnp_TxnRef: checkout.get('vnp_TxnRef')!,
        vnp_Amount: checkout.get('vnp_Amount')!,
        vnp_OrderInfo: checkout.get('vnp_OrderInfo')!,
        vnp_PayDate: checkout.get('vnp_CreateDate')!,
        vnp_TransactionNo: String(Date.now()),
        vnp_ResponseCode: '00',
        vnp_TransactionStatus: '00',
        vnp_BankCode: 'NCB',
        vnp_CardType: 'ATM',
      };
      const vnp_SecureHash = signVnpParams(params, app.get(AppConfig).get('VNPAY_HASH_SECRET'));
      const callback = await request(http)
        .get(API + '/payments/vnpay/ipn')
        .query(new URLSearchParams({ ...params, vnp_SecureHash }).toString())
        .expect(200);
      expect(callback.body).toMatchObject({ RspCode: '00' });
      await deliver(payment.paymentId, 'payment.succeeded');
      expect(
        await prisma.technicianLedgerEntry.findUniqueOrThrow({
          where: { sourceKey: `payment.succeeded:${payment.paymentId}` },
        }),
      ).toMatchObject({ technicianId: v.tech.id, amount: earning });
    }
    expect(await getBooking(v.bookingId)).toMatchObject({
      status: 'COMPLETED',
      paymentStatus: 'PAID',
      total,
    });
    await deliver(v.bookingId, 'booking.status_changed');
  }

  const listingRow = (v: Visit) =>
    prisma.resaleListing.findUniqueOrThrow({ where: { id: v.listing.id } });
  const publish = (v: Visit) =>
    call(v.seller, 'post', `${LISTINGS}/${v.listing.id}/publish`).send({ askingPrice: 500_000 });
  const sellerView = async (v: Visit) =>
    (await call(v.seller, 'get', `${LISTINGS}/${v.listing.id}`).expect(200)).body as ResaleListing;
  const buyerView = async (v: Visit, buyer: Actor) =>
    (await call(buyer, 'get', `/resale/listings/${v.listing.id}`).expect(200))
      .body as ResaleMarketDetail;
  async function expectBlocked(v: Visit) {
    expect(await listingRow(v)).toMatchObject({ status: 'BLOCKED' });
    expect((await publish(v).expect(409)).body).toMatchObject({
      code: 'RESALE_INVALID_TRANSITION',
    });
  }

  // Chạy processor thật của worker với đúng payload mà listener hẹn giờ.
  const runExpiryJob = (bookingId: string, quoteId: string) =>
    worker.get(RepairQuoteExpiryProcessor).process({
      id: jobIdOf(REPAIR_QUOTE_EXPIRY.name, quoteId),
      name: REPAIR_QUOTE_EXPIRY.name,
      data: { bookingId, quoteId },
      attemptsMade: 0,
    } as Job);
  const backdate = (quoteId: string) =>
    prisma.repairQuote.update({
      where: { id: quoteId },
      data: { createdAt: new Date(Date.now() - 16 * 60_000) },
    });

  it.each(['gateway', 'cash'] as const)(
    'M7.1 sửa 300.000, kiểm lại đạt, trả qua %s, đăng được và người mua thấy đã sửa',
    async (method) => {
      const v = await visit();
      expect(await submit(v, BROKEN)).toMatchObject({ grade: 'FAILED', total: 165_000 });
      expect((await detail(v)).canQuote).toBe(true);
      // Đường tải ảnh báo giá thật cũng phải mở cho lịch kiểm định.
      const uploaded = await call(v.tech, 'post', `/bookings/${v.bookingId}/quote-photos`)
        .attach('photo', await png(), 'fault.png')
        .expect(201);
      const proposed = await postWithKey(v.tech, `/bookings/${v.bookingId}/quotes`, {
        lines: [PUMP],
        note: 'Bơm xả hỏng',
        photos: [(uploaded.body as { photoId: string }).photoId],
      }).expect(201);
      expect(proposed.body).toMatchObject({ amount: 300_000, total: 465_000 });
      const quoteId = (proposed.body as { id: string }).id;
      quoteIds.push(quoteId);
      expect(await money(v.bookingId)).toEqual(UNREPAIRED);

      // §10: listener hẹn job tự từ chối sau đúng 15 phút.
      await deliver(v.bookingId, 'booking.quote_proposed');
      const queued = await worker
        .get<Queue>(getQueueToken(REPAIR_QUOTE_EXPIRY.queueName))
        .getJob(jobIdOf(REPAIR_QUOTE_EXPIRY.name, quoteId));
      // Đếm từ lúc báo giá, nên luôn ngắn hơn 15 phút một chút.
      expect(queued?.delay).toBeGreaterThan(14 * 60_000);
      expect(queued?.delay).toBeLessThanOrEqual(15 * 60_000);

      await decide(v, quoteId, true).expect(200);
      expect(await money(v.bookingId)).toEqual(APPROVED);
      // Job chạy sau khi khách đã trả lời không được lật quyết định.
      await backdate(quoteId);
      await runExpiryJob(v.bookingId, quoteId);
      expect(await quoteRows(v.bookingId)).toMatchObject([{ approved: true }]);

      const result = await recheck(v, await recheckBody(v)).expect(201);
      expect(result.body).toEqual({
        grade: 'GOOD',
        canPublish: true,
        listingFee: 10_000,
        total: 475_000,
      });
      expect(await money(v.bookingId)).toEqual(PASSED);
      expect((await detail(v)).recheck).toMatchObject({ grade: 'GOOD' });

      await payAndComplete(v, method, 475_000, 360_000);
      expect(await listingRow(v)).toMatchObject({ status: 'READY' });
      expect((await sellerView(v)).inspection).toMatchObject({
        grade: 'GOOD',
        listingFee: 10_000,
        repair: { items: [PUMP_TITLE], at: expect.any(String), passed: true },
      });
      expect((await publish(v).expect(200)).body).toMatchObject({ status: 'PUBLISHED' });
      const buyer = await actor('CUSTOMER');
      expect((await buyerView(v, buyer)).report.repaired).toEqual({
        items: [PUMP_TITLE],
        at: (await getReport(v.bookingId)).recheckedAt!.toISOString(),
      });
    },
  );

  it('M7.2 người bán từ chối: không đăng được, chỉ thu phí kiểm định', async () => {
    const v = await visit();
    await submit(v, BROKEN);
    const quoteId = await quoted(v);
    await decide(v, quoteId, false).expect(200);
    expect(await money(v.bookingId)).toEqual(UNREPAIRED);
    await payAndComplete(v, 'cash', 165_000, 120_000);
    await expectBlocked(v);
    expect((await sellerView(v)).inspection).toMatchObject({ grade: 'FAILED', repair: null });
  });

  it('M7.2 quá 15 phút: processor tự từ chối, duyệt muộn bị chặn', async () => {
    const v = await visit();
    await submit(v, BROKEN);
    const quoteId = await quoted(v);
    // Chưa tới hạn thì job không làm gì.
    await runExpiryJob(v.bookingId, quoteId);
    expect(await quoteRows(v.bookingId)).toMatchObject([{ approved: null }]);
    await backdate(quoteId);
    expect((await decide(v, quoteId, true).expect(409)).body).toMatchObject({
      code: 'BOOKING_GUARD_FAILED',
    });
    await runExpiryJob(v.bookingId, quoteId);
    await runExpiryJob(v.bookingId, quoteId);
    expect(await quoteRows(v.bookingId)).toMatchObject([{ approved: false }]);
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: v.bookingId, type: 'booking.quote_decided' },
      }),
    ).toBe(1);
    expect(await money(v.bookingId)).toEqual(UNREPAIRED);
    await payAndComplete(v, 'gateway', 165_000, 120_000);
    await expectBlocked(v);
  });

  // §10: worker nhận sự kiện trễ thì hạn vẫn tính từ lúc báo giá, không cộng thêm 15 phút.
  it.each([
    ['trễ 10 phút', 10, 4 * 60_000, 5 * 60_000],
    ['trễ quá hạn', 20, 0, 0],
  ])('M7.2 sự kiện báo giá tới %s: job hẹn theo thời gian còn lại', async (_, late, min, max) => {
    const v = await visit();
    await submit(v, BROKEN);
    const quoteId = await quoted(v);
    await prisma.repairQuote.update({
      where: { id: quoteId },
      data: { createdAt: new Date(Date.now() - late * 60_000) },
    });
    await deliver(v.bookingId, 'booking.quote_proposed');
    const queued = await worker
      .get<Queue>(getQueueToken(REPAIR_QUOTE_EXPIRY.queueName))
      .getJob(jobIdOf(REPAIR_QUOTE_EXPIRY.name, quoteId));
    expect(queued).toBeDefined();
    expect(queued?.delay).toBeGreaterThanOrEqual(min);
    expect(queued?.delay).toBeLessThanOrEqual(max);
  });

  it('M7.2 duyệt nhưng kiểm lại vẫn lỗi: bỏ tiền sửa khỏi hóa đơn', async () => {
    const { v } = await approved();
    expect(await money(v.bookingId)).toEqual(APPROVED);
    const result = await recheck(v, await recheckBody(v, BROKEN)).expect(201);
    expect(result.body).toEqual({
      grade: 'FAILED',
      canPublish: false,
      listingFee: 0,
      total: 165_000,
    });
    expect(await money(v.bookingId)).toEqual(UNREPAIRED);
    await payAndComplete(v, 'cash', 165_000, 120_000);
    await expectBlocked(v);
    expect((await sellerView(v)).inspection).toMatchObject({
      grade: 'FAILED',
      listingFee: 0,
      repair: { items: [PUMP_TITLE], passed: false },
    });
  });

  // §6.2, §11: hai app đếm ngược theo số giây server trả, và khách thấy tiền sửa đã được bỏ.
  it('M8b hai bên thấy thời gian còn lại khi chờ duyệt, và khách thấy tiền sửa bị bỏ', async () => {
    const v = await visit();
    await submit(v, BROKEN);
    const quoteId = await quoted(v);
    const read = async (who: Actor, path: string) =>
      (
        await request(http)
          .get(API + path)
          .auth(who.token, { type: 'bearer' })
          .expect(200)
      ).body as unknown;
    const forSeller = async () =>
      ((await read(v.seller, `/bookings/${v.bookingId}/quotes`)) as Record<string, unknown>[])[0];
    const forTechnician = async () =>
      ((await read(v.tech, `${v.job}/onsite`)) as { quote: Record<string, unknown> }).quote;

    await prisma.repairQuote.update({
      where: { id: quoteId },
      data: { createdAt: new Date(Date.now() - 5 * 60_000) },
    });
    for (const quote of [await forSeller(), await forTechnician()]) {
      expect(quote).toMatchObject({ id: quoteId, approved: null });
      expect(quote.expiresInSec).toBeGreaterThan(580);
      expect(quote.expiresInSec).toBeLessThanOrEqual(600);
    }
    await decide(v, quoteId, true).expect(200);
    expect(await forSeller()).toMatchObject({ approved: true, voided: false });
    expect(await forSeller()).not.toHaveProperty('expiresInSec');
    expect(await forTechnician()).not.toHaveProperty('expiresInSec');
    await recheck(v, await recheckBody(v, BROKEN)).expect(201);
    expect(await forSeller()).toMatchObject({ approved: true, voided: true });
  });

  // §6.2 "Khi nào báo giá được", "Số lần", "Giá": mỗi ca không được thêm dòng báo giá hay đổi tiền.
  async function expectQuoteRejected(
    v: Visit,
    attempt: PromiseLike<{ status: number; body: unknown }>,
    status = 409,
    code = 'BOOKING_GUARD_FAILED',
  ) {
    const before = { rows: await quoteRows(v.bookingId), money: await money(v.bookingId) };
    const response = await attempt;
    expect({ status: response.status, body: response.body }).toMatchObject({
      status,
      body: { code },
    });
    expect(await quoteRows(v.bookingId)).toEqual(before.rows);
    expect(await money(v.bookingId)).toEqual(before.money);
  }

  it('M7.3 chưa nộp phiếu thì không báo giá được', async () => {
    const v = await visit();
    await expectQuoteRejected(v, propose(v));
  });

  it.each<[string, Answers]>([
    ['GOOD', {}],
    ['FAIR', { 'condition.body': 'DEFECT' }],
    ['INCONCLUSIVE', { 'operation.spin': 'NOT_TESTED' }],
    ['INCONCLUSIVE', { 'identity.model': 'DEFECT', 'operation.spin': 'DEFECT' }],
  ])('M7.3 phiếu %s thì không báo giá được (%j)', async (grade, answers) => {
    const v = await visit();
    expect(await submit(v, answers)).toMatchObject({ grade });
    expect((await detail(v)).canQuote).toBe(false);
    await expectQuoteRejected(v, propose(v));
    const upload = await call(v.tech, 'post', `/bookings/${v.bookingId}/quote-photos`)
      .attach('photo', await png(), 'fault.png')
      .expect(409);
    expect(upload.body).toMatchObject({ code: 'BOOKING_GUARD_FAILED' });
  });

  it('M7.3 mỗi lượt một báo giá, kể cả lần đầu bị từ chối', async () => {
    const v = await visit();
    await submit(v, BROKEN);
    await decide(v, await quoted(v), false).expect(200);
    expect((await detail(v)).canQuote).toBe(false);
    await expectQuoteRejected(v, propose(v));
  });

  it('M7.3 sai loại máy, ngoài khung giá, KTV khác đều bị từ chối', async () => {
    const v = await visit();
    await submit(v, BROKEN);
    for (const line of [
      { code: 'fridge.fan', price: 300_000 },
      { code: 'tap', price: 300_000 },
      { code: PUMP.code, price: 199_999 },
      { code: PUMP.code, price: 450_001 },
    ])
      await expectQuoteRejected(v, propose(v, [line]));
    const other = await actor('TECHNICIAN', ['INSPECTION']);
    await expectQuoteRejected(v, propose(v, [PUMP], other), 404, 'NOT_FOUND');
    // Biên trên vẫn hợp lệ, để chắc các ca trên bị chặn vì đúng lý do.
    const edge = await propose(v, [{ code: PUMP.code, price: 450_000 }]).expect(201);
    quoteIds.push((edge.body as { id: string }).id);
  });

  it('M7.4 duyệt song song với hết hạn chỉ có một kết quả và tiền khớp', async () => {
    for (let round = 0; round < 5; round += 1) {
      const v = await visit();
      await submit(v, BROKEN);
      const quoteId = await quoted(v);
      // Job được xem như chạy sau hạn (now tương lai) trong khi lệnh duyệt tới lúc còn hạn.
      const [response, expired] = await Promise.all([
        decide(v, quoteId, true),
        app
          .get(RepairQuoteService)
          .expirePending(v.bookingId, quoteId, new Date(Date.now() + 16 * 60_000)),
      ]);
      expect([200, 409]).toContain(response.status);
      expect(expired).toBe(response.status === 409);
      expect(await quoteRows(v.bookingId)).toMatchObject([{ approved: !expired }]);
      expect(await money(v.bookingId)).toEqual(expired ? UNREPAIRED : APPROVED);
      expect(
        await prisma.outboxEvent.count({
          where: { aggregateId: v.bookingId, type: 'booking.quote_decided' },
        }),
      ).toBe(1);
    }
  }, 120_000);

  it.each([
    ['đạt', {} as Answers, PASSED],
    ['không đạt', { 'operation.spin': 'DEFECT' } as Answers, UNREPAIRED],
  ])('M7.4 kiểm lại song song (%s) đổi tiền đúng một lần', async (_name, answers, expected) => {
    const { v } = await approved();
    const body = await recheckBody(v, answers);
    const keys = [randomUUID(), randomUUID()];
    const responses = await Promise.all(keys.map((key) => recheck(v, body, v.tech, key)));
    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(responses.find(({ status }) => status === 409)?.body).toMatchObject({
      code: 'RESALE_REPORT_EXISTS',
    });
    expect(await money(v.bookingId)).toEqual(expected);
    const winner = responses.findIndex(({ status }) => status === 201);
    await recheck(v, body, v.tech, keys[winner])
      .expect(201)
      .expect('Idempotent-Replayed', 'true')
      .expect(responses[winner].body);
    expect((await recheck(v, body).expect(409)).body).toMatchObject({
      code: 'RESALE_REPORT_EXISTS',
    });
    expect(await money(v.bookingId)).toEqual(expected);
  });

  // AC18: máy rò điện, chưa thử được vận hành.
  async function leaking() {
    const v = await visit();
    const { checklist } = await detail(v);
    const answers: Answers = { 'safety.leakage-current': 'DEFECT' };
    for (const { code } of checklist)
      if (code.startsWith('operation.')) answers[code] = 'NOT_TESTED';
    expect(await submit(v, answers)).toMatchObject({ grade: 'FAILED' });
    expect((await detail(v)).canQuote).toBe(true);
    await decide(v, await quoted(v), true).expect(200);
    expect((await detail(v)).canQuote).toBe(false);
    return v;
  }

  it('C5 ảnh B tải trước duyệt vẫn bị từ chối dù chỉ A được dùng làm nhãn', async () => {
    const v = await visit();
    const unused = await inspectionPhoto(v);
    await submit(v, BROKEN);
    const quoteId = await quoted(v);
    await decide(v, quoteId, true).expect(200);
    const fresh = await inspectionPhoto(v);
    const report = await getReport(v.bookingId);
    expect(report.labelPhotoKey).toBeTruthy();
    expect(report.labelPhotoKey).not.toBe(unused);
    expect(await money(v.bookingId)).toEqual(APPROVED);

    // §6.2: chọn kết quả vẫn hỏng để phát hiện cả việc trừ nhầm tiền sửa.
    const { results } = await recheckBody(v, BROKEN);
    const rejected = await recheck(v, { results, photoKeys: [unused] });
    expect(await money(v.bookingId)).toEqual(APPROVED);
    expect(await getReport(v.bookingId)).toEqual(report);
    expect(rejected.status).toBe(400);
    expect(rejected.body).toMatchObject({ code: 'RESALE_PHOTO_INVALID' });
    await recheck(v, { results, photoKeys: [fresh] }).expect(201);
  });

  it('C5 nhận ảnh tải ngay sau duyệt, từ chối ảnh lịch khác, khóa bịa và ảnh trùng', async () => {
    const { v } = await approved();
    const fresh = await inspectionPhoto(v);
    const foreign = await inspectionPhoto((await approved()).v);
    const missing = fresh.slice(0, fresh.lastIndexOf('/') + 1) + randomUUID() + '.jpg';
    const { results } = await recheckBody(v);
    const report = await getReport(v.bookingId);
    for (const photoKeys of [[foreign], [missing], [fresh, fresh]]) {
      await recheck(v, { results, photoKeys }).expect(400);
      expect(await getReport(v.bookingId)).toEqual(report);
      expect(await money(v.bookingId)).toEqual(APPROVED);
    }
    await recheck(v, { results, photoKeys: [fresh] }).expect(201);
    expect(await money(v.bookingId)).toEqual(PASSED);
  });

  it('M7.5 kiểm lại phải đủ đúng mục an toàn, vận hành và ảnh của lịch này', async () => {
    const v = await leaking();
    const good = await recheckBody(v);
    const other = await visit();
    const foreignKey = await inspectionPhoto(other);
    const missing = good.results.filter(({ code }) => code !== 'operation.spin');
    for (const body of [
      { ...good, results: missing },
      { ...good, results: [...good.results, answer('condition.body', 'OK')] },
      { ...good, photoKeys: [] },
      { ...good, photoKeys: [foreignKey] },
      // Ảnh nhãn của lần nộp đầu chụp trước khi sửa, không phải bằng chứng đã sửa.
      { ...good, photoKeys: [...good.photoKeys, (await getReport(v.bookingId)).labelPhotoKey!] },
    ]) {
      await recheck(v, body).expect(400);
      expect(await money(v.bookingId)).toEqual(APPROVED);
      expect((await getReport(v.bookingId)).recheckedAt).toBeNull();
    }
    await recheck(v, good).expect(201);
    expect(await money(v.bookingId)).toEqual(PASSED);
  });

  it('M7.5 mục vận hành còn NOT_TESTED thì không đăng được và không thu tiền sửa', async () => {
    const v = await leaking();
    const body = await recheckBody(v, { 'operation.spin': 'NOT_TESTED' });
    const result = await recheck(v, body).expect(201);
    expect(result.body).toEqual({
      grade: 'INCONCLUSIVE',
      canPublish: false,
      listingFee: 0,
      total: 165_000,
    });
    expect(await money(v.bookingId)).toEqual(UNREPAIRED);
    await payAndComplete(v, 'cash', 165_000, 120_000);
    await expectBlocked(v);
  });

  // Lịch sửa chữa thường: dựng tới ARRIVED thẳng trong DB, báo giá và quyết định đi qua HTTP.
  async function repairJob() {
    const customer = await actor('CUSTOMER');
    const tech = await actor('TECHNICIAN', ['REPAIR']);
    const service = await prisma.service.create({
      data: {
        code: `m7-${randomUUID()}`,
        domain: 'REPAIR',
        title: 'Sửa chữa kiểm thử M7',
        description: 'Mô tả',
        durationMin: 60,
        basePrice: 100_000,
      },
    });
    const urgency = await prisma.repairUrgency.create({
      data: { code: `m7-${randomUUID()}`, label: 'Thường', etaLabel: 'Trong ngày', fee: 0 },
    });
    const address = await prisma.address.create({
      data: {
        userId: customer.id,
        label: 'Nhà',
        line1: 'Số 8',
        ward: 'Phường 1',
        district: 'Quận 1',
        city: 'TP.HCM',
        lat: 10.78,
        lng: 106.7,
      },
    });
    const booked = await postWithKey(customer, '/bookings', {
      serviceId: service.id,
      urgencyId: urgency.id,
      addressId: address.id,
      scheduledStart: new Date(Date.now() + DAY).toISOString(),
    }).expect(201);
    const { id, total } = booked.body as { id: string; total: number };
    await prisma.booking.update({
      where: { id },
      data: { status: 'ARRIVED', technicianId: tech.id },
    });
    // Chỉ các trường mà propose và decide dùng tới.
    const v = { seller: customer, tech, bookingId: id, job: `/technician/jobs/${id}` } as Visit;
    return { v, total };
  }

  it('M7.6 lịch sửa chữa thường vẫn báo giá, từ chối, báo giá lại như cũ', async () => {
    const line = [{ code: 'tap', price: 100_000 }];
    const rejected = await repairJob();
    const first = await propose(rejected.v, line).expect(201);
    await decide(rejected.v, (first.body as { id: string }).id, false).expect(200);
    // Luật cũ: còn ARRIVED mà đã bị từ chối thì không báo giá lại.
    await propose(rejected.v, line).expect(409);

    const { v, total } = await repairJob();
    const initial = await propose(v, line).expect(201);
    await decide(v, (initial.body as { id: string }).id, true).expect(200);
    await request(http)
      .put(API + v.job + '/status')
      .auth(v.tech.token, { type: 'bearer' })
      .send({ to: 'IN_PROGRESS' })
      .expect(200);
    const extra = await propose(v, line).expect(201);
    // Báo giá thường không có hạn, phản hồi giữ nguyên như trước.
    const [pending] = (
      await request(http)
        .get(API + `/bookings/${v.bookingId}/quotes`)
        .auth(v.seller.token, { type: 'bearer' })
        .expect(200)
    ).body as Record<string, unknown>[];
    expect(pending).toMatchObject({ approved: null });
    expect(pending).not.toHaveProperty('expiresInSec');
    expect(pending).not.toHaveProperty('voided');
    await decide(v, (extra.body as { id: string }).id, false).expect(200);
    const again = await propose(v, line).expect(201);
    expect(again.body).toMatchObject({ amount: 100_000, total: total + 200_000 });
    expect(await quoteRows(v.bookingId)).toHaveLength(3);
    expect((await getBooking(v.bookingId)).total).toBe(total + 100_000);
  });

  it('M7.6 danh mục sửa nhà không lộ hạng mục máy; lọc category chỉ ra đúng loại', async () => {
    const customer = await actor('CUSTOMER');
    for (const path of ['/repair-options', '/repair-items']) {
      const body = JSON.stringify((await call(customer, 'get', path).expect(200)).body);
      expect(body).not.toContain('washer.');
      expect(body).not.toContain('fridge.');
    }
    for (const category of ['WASHER', 'FRIDGE']) {
      const path = `/repair-options?category=${category}`;
      const response = await call(customer, 'get', path).expect(200);
      const codes = (response.body as { code: string }[]).map(({ code }) => code).sort();
      expect(codes).toEqual(
        inspectionRepairItems
          .map(({ code }) => code)
          .filter((code) => code.startsWith(`${category.toLowerCase()}.`))
          .sort(),
      );
    }
  });

  it('M7.7 danh sách và chi tiết của người mua không có số tiền sửa', async () => {
    const v = await visit();
    await submit(v, BROKEN);
    // Số lẻ để dò được trong JSON; bội của 5 để 80% vẫn là số nguyên.
    const response = await propose(v, [{ code: PUMP.code, price: 301_335 }]).expect(201);
    const { id } = response.body as { id: string };
    quoteIds.push(id);
    await decide(v, id, true).expect(200);
    await recheck(v, await recheckBody(v)).expect(201);
    await payAndComplete(v, 'cash', 476_335, 361_068);
    await publish(v).expect(200);
    const buyer = await actor('CUSTOMER');
    const list = await call(buyer, 'get', '/resale/listings')
      .query({ district: v.area })
      .expect(200);
    expect((list.body as { items: unknown[] }).items).toHaveLength(1);
    for (const body of [list.body as unknown, await buyerView(v, buyer)]) {
      const json = JSON.stringify(body);
      for (const secret of ['301335', '451335', '476335', '361068']) {
        // UUID có thể tình cờ chứa dãy số, nên chỉ so giá trị số trọn vẹn.
        expect(json).not.toMatch(new RegExp(`(?<![0-9a-f-])${secret}(?![0-9a-f-])`));
      }
      expect(json).not.toMatch(/"(amount|price|subtotal|total|platformFee|repairAmount|lines)"/);
    }
  });

  it('M7.8 sửa xong còn vết xước: FAIR, lần một không bị ghi đè', async () => {
    const v = await visit();
    await submit(v, { 'condition.body': 'DEFECT', 'operation.spin': 'DEFECT' });
    const first = await getReport(v.bookingId);
    await decide(v, await quoted(v), true).expect(200);
    const body = await recheckBody(v);
    const result = await recheck(v, body).expect(201);
    expect(result.body).toEqual({
      grade: 'FAIR',
      canPublish: true,
      listingFee: 10_000,
      total: 475_000,
    });
    const after = await getReport(v.bookingId);
    expect(after.results).toEqual(first.results);
    expect(after.labelPhotoKey).toBe(first.labelPhotoKey);
    expect(after.grade).toBe('FAIR');
    expect(after.recheckResults).toEqual(body.results);
    expect(after.recheckPhotoKeys).toEqual(body.photoKeys);
    const technician = await detail(v);
    expect(technician.report).toMatchObject({ grade: 'FAILED' });
    // §6.2: admin thấy cả hai lần để so, mục đã sửa còn nguyên câu trả lời cũ.
    const { inspection } = adminResaleListingDetailSchema.parse(
      (
        await call(await actor('ADMIN'), 'get', `/admin/resale/listings/${v.listing.id}`).expect(
          200,
        )
      ).body,
    );
    const spin = (items?: { code: string; answer: string }[] | null) =>
      items?.find(({ code }) => code === 'operation.spin')?.answer;
    expect([spin(inspection?.firstItems), spin(inspection?.items)]).toEqual(['DEFECT', 'OK']);
    expect(inspection?.repair).toMatchObject({ passed: true });
    expect(technician.recheck).toMatchObject({ grade: 'FAIR', photos: [expect.any(String)] });

    await payAndComplete(v, 'gateway', 475_000, 360_000);
    await publish(v).expect(200);
    const view = await buyerView(v, await actor('CUSTOMER'));
    expect(view.grade).toBe('FAIR');
    const answers = new Map(view.report.items.map((item) => [item.code, item.answer]));
    expect(answers.get('condition.body')).toBe('DEFECT');
    expect(answers.get('operation.spin')).toBe('OK');
  });

  it('M7.9 báo xong bị chặn khi báo giá chờ hoặc chưa kiểm lại; ảnh cũ hết hiệu lực', async () => {
    const v = await visit();
    await submit(v, BROKEN);
    const quoteId = await quoted(v);
    const blocked = async (body: object, status: number) => {
      expect((await workDone(v, body).expect(status)).body).toMatchObject({
        code: 'BOOKING_GUARD_FAILED',
      });
      expect(await getBooking(v.bookingId)).toMatchObject({ status: 'IN_PROGRESS' });
    };
    const stale = await workPhotos(v);
    // Báo giá đang chờ là xung đột trạng thái (409, như dịch vụ sửa chữa); thiếu kiểm lại là chưa đủ điều kiện (400).
    await blocked(stale, 409);
    await decide(v, quoteId, true).expect(200);
    // Duyệt làm tăng phiên bản lịch nên ảnh tải trước đó không dùng được nữa, chưa cần tới bước kiểm lại.
    expect((await workDone(v, stale).expect(400)).body).toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await blocked(await workPhotos(v), 400);
    await recheck(v, await recheckBody(v)).expect(201);
    expect((await workDone(v, stale).expect(400)).body).toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    expect((await workDone(v, await workPhotos(v)).expect(201)).body).toMatchObject({
      status: 'WORK_DONE',
    });
  });

  it.each([
    ['đạt', {} as Answers, 460_000, 25_000, 450_000],
    ['không đạt', { 'operation.spin': 'DEFECT' } as Answers, 150_000, 15_000, 150_000],
  ])(
    'voucher 10%%, kiểm lại %s giữ nguyên discount',
    async (_name, answers, total, platformFee, subtotal) => {
      const code = `M7-${randomUUID()}`;
      await prisma.voucher.create({
        data: {
          code,
          discountType: 'PERCENT',
          value: 10,
          startsAt: new Date(Date.now() - DAY),
          endsAt: new Date(Date.now() + 2 * DAY),
        },
      });
      const v = await visit({ voucherCode: code });
      await submit(v, BROKEN);
      await decide(v, await quoted(v), true).expect(200);
      expect(await money(v.bookingId)).toEqual({
        subtotal: 450_000,
        platformFee: 15_000,
        discount: 15_000,
        total: 450_000,
      });
      const result = await recheck(v, await recheckBody(v, answers)).expect(201);
      expect(result.body).toMatchObject({ total });
      expect(await money(v.bookingId)).toEqual({
        subtotal,
        platformFee,
        discount: 15_000,
        total,
      });
    },
  );

  it('hạn phiếu 30 ngày tính từ lần kiểm lại', async () => {
    const { v, quoteId } = await approved();
    // Lùi lần nộp đầu 10 ngày để phân biệt với hạn tính từ lần kiểm lại.
    await prisma.resaleInspection.update({
      where: { bookingId: v.bookingId },
      data: {
        submittedAt: new Date(Date.now() - 10 * DAY),
        expiresAt: new Date(Date.now() + 20 * DAY),
      },
    });
    const started = Date.now();
    await recheck(v, await recheckBody(v)).expect(201);
    const report = await getReport(v.bookingId);
    expect(report.repairQuoteId).toBe(quoteId);
    expect(report.repairedItems).toEqual([PUMP_TITLE]);
    expect(report.recheckedAt!.getTime()).toBeGreaterThanOrEqual(started);
    expect(report.expiresAt!.getTime() - report.recheckedAt!.getTime()).toBe(30 * DAY);
  });

  it('chỉ KTV được gán gọi recheck, và chỉ sau khi báo giá được duyệt', async () => {
    const v = await visit();
    await submit(v, BROKEN);
    const body = await recheckBody(v);
    const denied = async () => {
      expect((await recheck(v, body).expect(409)).body).toMatchObject({
        code: 'BOOKING_GUARD_FAILED',
      });
      expect(await money(v.bookingId)).toEqual(UNREPAIRED);
      expect((await getReport(v.bookingId)).recheckedAt).toBeNull();
    };
    await denied(); // chưa báo giá
    const quoteId = await quoted(v);
    await denied(); // đang chờ
    for (const [who, status] of [
      [v.seller, 403],
      [await actor('ADMIN'), 403],
      [await actor('TECHNICIAN', ['INSPECTION']), 404],
    ] as const)
      await recheck(v, body, who).expect(status);
    await decide(v, quoteId, false).expect(200);
    await denied(); // đã từ chối
  });

  // §6.1: "hoàn hết" tính trên cả số khách đã trả, gồm tiền sửa và phí đăng tin, không phải riêng phí kiểm định.
  it('khiếu nại sau khi sửa đạt: hoàn đúng phí kiểm định thì phiếu còn, hoàn nốt mới vô hiệu', async () => {
    const { v } = await approved();
    await recheck(v, await recheckBody(v)).expect(201);
    await payAndComplete(v, 'cash', 475_000, 360_000);
    await publish(v).expect(200);
    const admin = await actor('ADMIN');
    const buyer = await actor('CUSTOMER');
    const refund = async (refundAmount: number) => {
      const photoKey = `disputes/${v.seller.id}/${randomUUID()}.jpg`;
      objects.set(photoKey, await png());
      const created = await postWithKey(v.seller, '/disputes', {
        bookingId: v.bookingId,
        kind: 'SERVICE_QUALITY',
        description: 'Máy sửa xong vẫn kêu to khi vắt',
        photoKeys: [photoKey],
      }).expect(201);
      const { id } = created.body as { id: string };
      await deliver(id, 'dispute.opened');
      // Đang khiếu nại thì người mua không thấy tin.
      await call(buyer, 'get', `/resale/listings/${v.listing.id}`).expect(404);
      await call(admin, 'post', `/admin/disputes/${id}/review`).expect(200);
      await postWithKey(admin, `/admin/disputes/${id}/resolve`, {
        outcome: 'REFUND',
        refundAmount,
        note: 'Hoàn tiền kiểm định và sửa',
      }).expect(200);
      const { id: refundId } = await prisma.refund.findFirstOrThrow({ where: { disputeId: id } });
      await deliver(refundId, 'refund.succeeded');
      await deliver(id, 'dispute.resolved');
    };

    await refund(165_000);
    expect((await getReport(v.bookingId)).invalidatedAt).toBeNull();
    expect((await buyerView(v, buyer)).report.repaired).toMatchObject({ items: [PUMP_TITLE] });

    await refund(310_000);
    expect((await getReport(v.bookingId)).invalidatedAt).toEqual(expect.any(Date));
    expect(await listingRow(v)).toMatchObject({ status: 'HIDDEN', hiddenReason: 'EXPIRED' });
    await call(buyer, 'get', `/resale/listings/${v.listing.id}`).expect(404);
    expect((await publish(v).expect(409)).body).toMatchObject({ code: 'RESALE_REPORT_EXPIRED' });
  });

  // §6.7: chỉ chen giao dịch khi đúng ảnh đã tới kho, luôn nhả kho kể cả khi việc chen hỏng.
  async function duringHead(key: string, pending: request.Test, work: () => Promise<void>) {
    let signal!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      signal = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    onHead = async (current) => {
      if (current !== key) return;
      signal();
      await held;
    };
    const response = pending.then((res) => res);
    try {
      await Promise.race([
        entered,
        response.then((res) => {
          throw new Error('HTTP ' + res.status + ' trước khi kiểm ảnh');
        }),
      ]);
      await work();
    } finally {
      onHead = undefined;
      release();
      await response;
    }
    return response;
  }

  const ACCOUNT_LOCKED = {
    code: 'AUTH_ACCOUNT_LOCKED',
    message: 'Tài khoản đã bị khóa. Vui lòng liên hệ hỗ trợ',
  };
  const NO_VISIT = { code: 'NOT_FOUND', message: 'Không tìm thấy lượt kiểm định' };
  const lockAccount = async (who: Actor) => {
    await prisma.user.update({ where: { id: who.id }, data: { status: 'LOCKED' } });
  };
  async function reportBody(v: Visit) {
    const { checklist } = await detail(v);
    return {
      results: checklist.map(({ code }) => answer(code, 'OK')),
      serial: `M7-${v.bookingId}`,
      labelPhotoKey: await inspectionPhoto(v),
    };
  }
  // Mọi thứ một lần nộp hoặc kiểm lại có thể ghi: phiếu, tiền, lịch sử tin.
  const written = async (v: Visit) => ({
    report: await getReport(v.bookingId),
    money: await money(v.bookingId),
    history: await prisma.resaleListingHistory.findMany({
      where: { listingId: v.listing.id },
      orderBy: { id: 'asc' },
    }),
  });

  it('§6.7 KTV bị khóa tài khoản khi chờ kho thì không nộp được phiếu', async () => {
    const v = await visit();
    const body = await reportBody(v);
    const before = await written(v);
    const send = postWithKey(v.tech, v.inspection + '/report', body);
    const res = await duringHead(body.labelPhotoKey, send, () => lockAccount(v.tech));
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject(ACCOUNT_LOCKED);
    expect(await written(v)).toEqual(before);
  });

  it('§6.7 KTV bị khóa tài khoản khi chờ kho thì kiểm lại không ghi và không đổi tiền', async () => {
    const { v } = await approved();
    const body = await recheckBody(v, BROKEN);
    const before = await written(v);
    const res = await duringHead(body.photoKeys[0], recheck(v, body), () => lockAccount(v.tech));
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject(ACCOUNT_LOCKED);
    expect(await written(v)).toEqual(before);
    expect(before.money).toEqual(APPROVED);
  });

  it('§6.7 đổi KTV khi chờ kho ở bước kiểm lại thì không ghi phiếu, không đổi tiền', async () => {
    const { v } = await approved();
    const other = await actor('TECHNICIAN', ['INSPECTION']);
    // Kết quả vẫn hỏng để phát hiện cả việc trừ nhầm tiền sửa.
    const body = await recheckBody(v, BROKEN);
    const before = await written(v);
    const res = await duringHead(body.photoKeys[0], recheck(v, body), async () => {
      await prisma.booking.update({
        where: { id: v.bookingId },
        data: { technicianId: other.id },
      });
    });
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject(NO_VISIT);
    expect(await written(v)).toEqual(before);
    expect(before.money).toEqual(APPROVED);
  });

  // §7: sai chủ trả 404 giống hệt không tồn tại, kể cả khi lịch đã có báo giá được duyệt.
  it('§7 lịch của KTV khác và lịch không tồn tại trả cùng một 404 ở cả ba đường', async () => {
    const { v } = await approved();
    const other = await actor('TECHNICIAN', ['INSPECTION']);
    const report = await reportBody(v);
    const second = await recheckBody(v);
    const image = await png();
    const before = await written(v);
    const routes = [
      (path: string) => call(other, 'post', path + '/photos').attach('photo', image, 'photo.png'),
      (path: string) => postWithKey(other, path + '/report', report),
      (path: string) => postWithKey(other, path + '/recheck', second),
    ];
    for (const route of routes) {
      const missing = await route(`/resale/inspections/${randomUUID()}`);
      const foreign = await route(v.inspection);
      for (const response of [missing, foreign]) {
        expect(response.status).toBe(404);
        expect(response.body).toMatchObject(NO_VISIT);
      }
    }
    expect(await written(v)).toEqual(before);
  });

  // §6.5: ảnh tải khi báo giá còn chờ là ảnh trước sửa, không làm bằng chứng kiểm lại được.
  it('§6.5 ảnh tải lúc báo giá đang chờ duyệt không dùng được sau khi duyệt', async () => {
    const v = await visit();
    await submit(v, BROKEN);
    const quoteId = await quoted(v);
    const early = await inspectionPhoto(v);
    await decide(v, quoteId, true).expect(200);
    const { results } = await recheckBody(v, BROKEN);
    const before = await written(v);
    const rejected = await recheck(v, { results, photoKeys: [early] }).expect(400);
    expect(rejected.body).toMatchObject({ code: 'RESALE_PHOTO_INVALID' });
    expect(await written(v)).toEqual(before);
  });

  // §6.7: khóa tài khoản sau khi guard đã cho qua nhưng trước khi server cấp phạm vi ảnh. Giữ dòng lịch để
  // request dừng ở bước khóa lịch, khóa tài khoản rồi mới nhả.
  it('§6.7 KTV bị khóa giữa guard và lúc cấp phạm vi ảnh thì tải ảnh trả 403', async () => {
    const v = await visit();
    const image = await png();
    const stored = objects.size;
    let response: Promise<request.Response> | undefined;
    await prisma.$transaction(
      async (tx) => {
        const [{ pid }] = await tx.$queryRaw<
          { pid: number }[]
        >`SELECT pg_backend_pid()::int AS pid`;
        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${v.bookingId}::uuid FOR UPDATE`;
        response = call(v.tech, 'post', v.inspection + '/photos')
          .attach('photo', image, 'photo.png')
          .then((res) => res);
        // Hỏi ngoài giao dịch này vì pg_stat_activity giữ nguyên ảnh chụp trong một giao dịch.
        const blocked = async () => {
          const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
          return n > 0;
        };
        for (let attempt = 0; !(await blocked()); attempt++) {
          if (attempt >= 100) throw new Error('Request tải ảnh không chờ khóa lịch');
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        await lockAccount(v.tech);
      },
      { timeout: 15_000 },
    );
    const res = await response!;
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject(ACCOUNT_LOCKED);
    expect(objects.size).toBe(stored);
  });
});
