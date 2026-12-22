/**
 * Layer E2E: kiểm API người mua và job hết hạn theo spec §5, §6.5, §7 và §10.
 * Dùng Postgres và Redis thật, fixture riêng theo từng ca và kho ảnh giả.
 */
import { randomInt, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { ResaleMarketDetail, UserRole } from '@homecare/shared';
import { resaleMarketDetailSchema, resaleMarketPageSchema } from '@homecare/shared';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import type Redis from 'ioredis';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { OutboxRelay } from '../src/common/outbox/outbox.relay';
import { PrismaService } from '../src/common/prisma/prisma.service';
import type { Prisma } from '../src/generated/prisma/client';
import { getQueueToken, jobIdOf, WorkerHost } from '../src/infra/queue';
import { REDIS } from '../src/infra/redis/redis.module';
import { StorageService } from '../src/infra/storage';
import { TokenService } from '../src/modules/identity';
import { NotificationDispatcher } from '../src/modules/notifications/processor/notification.dispatcher';
import { ReportExpiryProcessor } from '../src/modules/resale/processor/report-expiry.processor';
import { WorkerModule } from '../src/worker.module';

const MARKET = '/api/v1/resale/listings';
const OWN = '/api/v1/resale/my/listings';
const MEDIA = '/api/v1/resale/media';
const SERIAL = 'M1-PRIVATE-SERIAL-12345';
const ADDRESS = 'Số 319 đường riêng M1';

describe('Resale market (e2e)', () => {
  let app: NestExpressApplication;
  let worker: TestingModule;
  let http: Server;
  let prisma: PrismaService;
  let templateId: string;
  let serviceId: string;
  let listingIds: string[];
  let inspectionIds: string[];
  let userIds: string[];
  let district: string;

  beforeAll(async () => {
    const api = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue({ read: async () => Buffer.from('ảnh kiểm thử') })
      .compile();
    app = api.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);

    const service = await prisma.service.create({
      data: {
        code: `m1-${randomUUID()}`,
        domain: 'INSPECTION',
        title: 'Kiểm thử M1',
        description: 'Phiếu kiểm thử',
        basePrice: 150_000,
        durationMin: 120,
        isActive: false,
        checklistTemplates: {
          create: {
            version: 1,
            items: {
              create: { code: 'condition.body', label: 'Thân máy', required: true, sortOrder: 0 },
            },
          },
        },
      },
      include: { checklistTemplates: true },
    });
    serviceId = service.id;
    templateId = service.checklistTemplates[0].id;
    // §10: giữ listener và queue thật, điều khiển thời điểm nhận job trong test.
    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(WorkerHost)
      .useValue({})
      .compile();
    worker.useLogger(false);
    await worker.init();
    worker.get(OutboxRelay).onApplicationShutdown();
    worker.get(NotificationDispatcher).onApplicationShutdown();
  });

  beforeEach(() => {
    district = `Quận M1 ${randomUUID()}`;
    listingIds = [];
    inspectionIds = [];
    userIds = [];
  });

  afterEach(async () => {
    if (!prisma || !listingIds) return;
    const queue = worker.get<Queue>(getQueueToken('resale'));
    for (const id of inspectionIds) await queue.remove(jobIdOf('resale.report-expire', id));
    const redis = app.get<Redis>(REDIS);
    for (const id of userIds) {
      const keys = await redis.keys(`resale:phone:${id}:*`);
      if (keys.length) await redis.del(...keys);
    }
    await prisma.outboxEvent.deleteMany({
      where: { aggregateType: 'resale_listing', aggregateId: { in: listingIds } },
    });
    await prisma.auditLog.deleteMany({
      where: { entityType: 'resale_listing', entityId: { in: listingIds } },
    });
    await prisma.resaleListingHistory.deleteMany({ where: { listingId: { in: listingIds } } });
    await prisma.resaleListing.updateMany({
      where: { id: { in: listingIds } },
      data: { currentInspectionId: null },
    });
    await prisma.resaleInspection.deleteMany({ where: { listingId: { in: listingIds } } });
    await prisma.resaleListing.deleteMany({ where: { id: { in: listingIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  });

  afterAll(async () => {
    if (templateId) await prisma.checklistTemplate.delete({ where: { id: templateId } });
    if (serviceId) await prisma.service.delete({ where: { id: serviceId } });
    await worker?.close();
    await app?.close();
  });

  async function actor(role: UserRole = 'CUSTOMER', phone: string | null = null) {
    const { id } = await prisma.user.create({
      data: {
        role,
        fullName: 'Người bán M1',
        email: `m1-${randomUUID()}@example.com`,
        passwordHash: 'not-used',
        phone,
      },
    });
    userIds.push(id);
    const token = await app.get(TokenService).signAccessToken({ id, role }, randomUUID());
    return { id, token, phone };
  }

  const seller = () => actor('CUSTOMER', `09${randomInt(10_000_000, 100_000_000)}`);
  const call = (token: string, method: 'get' | 'post', path: string) =>
    request(http)[method](path).set('Authorization', `Bearer ${token}`);

  async function listing(
    sellerId: string,
    options: {
      row?: Partial<Prisma.ResaleListingUncheckedCreateInput>;
      report?: Partial<Prisma.ResaleInspectionUncheckedCreateInput>;
    } = {},
  ) {
    const photoId = randomUUID();
    const photoKey = `resale/listings/${sellerId}/${photoId}.jpg`;
    const row = await prisma.resaleListing.create({
      data: {
        sellerId,
        category: 'WASHER',
        brand: 'LG',
        model: 'M1',
        district,
        ward: 'Phường 1',
        city: 'TP.HCM',
        hasInvoice: false,
        photoKeys: [photoKey],
        status: 'PUBLISHED',
        askingPrice: 500_000,
        publishedAt: new Date(),
        serialKey: randomUUID(),
        ...options.row,
      },
    });
    listingIds.push(row.id);
    const bookingId = randomUUID();
    const labelId = randomUUID();
    const labelPhotoKey = `resale/inspections/${bookingId}/${labelId}.jpg`;
    const report = await prisma.resaleInspection.create({
      data: {
        listingId: row.id,
        bookingId,
        checklistTemplateId: templateId,
        itemSnapshot: { photoKeys: [photoKey] },
        addressSnapshot: { district, line1: ADDRESS },
        grade: 'GOOD',
        serial: SERIAL,
        labelPhotoKey,
        results: [{ code: 'condition.body', answer: 'OK' }],
        listingFee: 10_000,
        submittedAt: new Date(),
        issuedAt: new Date(),
        expiresAt: new Date(Date.now() + 86_400_000),
        ...options.report,
      },
    });
    inspectionIds.push(report.id);
    await prisma.resaleListing.update({
      where: { id: row.id },
      data: { currentInspectionId: report.id },
    });
    return { ...row, report, photoId, labelId, photoKey, labelPhotoKey };
  }

  // §5, §6.3, §6.5: ghi chú tự do của KTV và kết quả giấy tờ cũ không được làm lộ hay làm sai thông tin.
  it('redacts technician notes and drops paper results after the seller edits the claims', async () => {
    const [owner, buyer] = await Promise.all([seller(), actor()]);
    const claims = { purchaseYear: 2020, warrantyUntil: '2030-01-01', hasInvoice: true };
    const item = await listing(owner.id, {
      row: { ...claims, warrantyUntil: new Date(claims.warrantyUntil) },
      report: {
        itemSnapshot: { ...claims, photoKeys: [] },
        results: [
          { code: 'identity.serial', answer: 'OK', note: `Đọc được ${SERIAL}` },
          { code: 'papers.warranty', answer: 'OK', note: 'Phiếu ghi tên Nguyễn An' },
          {
            code: 'condition.body',
            answer: 'DEFECT',
            note: `Xước cạnh tem ${SERIAL.toLowerCase().split('').join(' ')}`,
          },
          {
            code: 'condition.door',
            answer: 'DEFECT',
            note: 'Móp 12 cm từ 2022, hỏi chủ 0912 345 678, +84.912.345.678 hoặc 0283-822-1234',
          },
        ],
      },
    });
    const items = async () => {
      const response = await call(buyer.token, 'get', `${MARKET}/${item.id}`).expect(200);
      return (response.body as ResaleMarketDetail).report.items;
    };
    expect(await items()).toEqual([
      expect.objectContaining({ code: 'identity.serial', note: null }),
      expect.objectContaining({ code: 'papers.warranty', answer: 'OK', note: null }),
      expect.objectContaining({ code: 'condition.body', note: 'Xước cạnh tem •••••' }),
      // Che số điện thoại, giữ nguyên số đo và năm.
      expect.objectContaining({
        code: 'condition.door',
        note: 'Móp 12 cm từ 2022, hỏi chủ •••••, ••••• hoặc •••••',
      }),
    ]);

    await prisma.resaleListing.update({
      where: { id: item.id },
      data: { warrantyUntil: new Date('2031-01-01') },
    });
    expect((await items()).map(({ code }) => code)).toEqual([
      'identity.serial',
      'condition.body',
      'condition.door',
    ]);
  });

  it.each(['expired', 'invalidated', 'disputed', 'hidden', 'unissued', 'unpriced'] as const)(
    'M1.1 loại tin %s khỏi danh sách, chi tiết, ảnh và số trước khi job chạy',
    async (state) => {
      const owner = await seller();
      const buyer = await actor();
      const row = await listing(owner.id, {
        row: {
          ...(state === 'hidden' ? { status: 'HIDDEN' } : {}),
          ...(state === 'unpriced' ? { askingPrice: null } : {}),
        },
        report: {
          ...(state === 'expired' ? { expiresAt: new Date(0) } : {}),
          ...(state === 'invalidated' ? { invalidatedAt: new Date() } : {}),
          ...(state === 'disputed' ? { disputeOpen: true } : {}),
          ...(state === 'unissued' ? { issuedAt: null } : {}),
        },
      });
      const page = await call(buyer.token, 'get', MARKET).query({ district }).expect(200);
      expect(resaleMarketPageSchema.parse(page.body).items).toEqual([]);
      await call(buyer.token, 'get', `${MARKET}/${row.id}`).expect(404);
      await call(buyer.token, 'get', `${MEDIA}/listing/${row.id}/${row.photoId}`).expect(404);
      await call(buyer.token, 'post', `${MARKET}/${row.id}/phone`).expect(404);
      await call(owner.token, 'get', `${MEDIA}/listing/${row.id}/${row.photoId}`).expect(200);
    },
  );

  it('M1.2 đếm 30 tin khác nhau kể cả khi bấm song song', async () => {
    const owner = await seller();
    const buyer = await actor();
    const rows = await Promise.all(Array.from({ length: 34 }, () => listing(owner.id)));
    const phone = (index: number) => `${MARKET}/${rows[index].id}/phone`;
    await request(http).post(phone(0)).expect(401);
    await call(owner.token, 'post', phone(0))
      .expect(409)
      .expect(({ body }) => {
        expect(body.code).toBe('RESALE_OWN_LISTING');
      });
    for (let i = 0; i < 29; i++)
      await call(buyer.token, 'post', phone(i)).expect(200, { phone: owner.phone });
    const results = await Promise.all(
      rows.slice(29).map(({ id }) => call(buyer.token, 'post', `${MARKET}/${id}/phone`)),
    );
    expect(results.map(({ status }) => status).sort()).toEqual([200, 429, 429, 429, 429]);
    for (const response of results.filter(({ status }) => status === 429))
      expect(response.body.code).toBe('RATE_LIMITED');
    await call(buyer.token, 'post', phone(0)).expect(200, { phone: owner.phone });
    const noPhone = await listing(buyer.id);
    await call(owner.token, 'post', `${MARKET}/${noPhone.id}/phone`).expect(404);
  });

  it('M1.3 quét JSON thẻ và phiếu, chỉ cho xem ảnh máy', async () => {
    const owner = await seller();
    const buyer = await actor();
    const row = await listing(owner.id);
    const page = await call(buyer.token, 'get', MARKET).query({ district }).expect(200);
    const detail = await call(buyer.token, 'get', `${MARKET}/${row.id}`).expect(200);
    for (const { body } of [page, detail]) {
      const json = JSON.stringify(body);
      for (const value of [
        SERIAL,
        ADDRESS,
        owner.phone!,
        'bookingId',
        row.report.bookingId,
        'sellerId',
        owner.id,
        row.photoKey,
        row.labelPhotoKey,
        row.labelId,
      ]) {
        expect(json).not.toContain(value);
      }
    }
    expect(resaleMarketPageSchema.parse(page.body).items[0]).toMatchObject({
      id: row.id,
      photo: row.photoId,
      isMine: false,
    });
    expect(resaleMarketDetailSchema.parse(detail.body)).toMatchObject({
      seller: {
        name: 'Người bán M1',
        phoneMasked: owner.phone!.replace(/^(\d{3})\d{4}(\d{3})$/, '$1••••$2'),
      },
      report: {
        serialTail: '12345',
        items: [{ code: 'condition.body', label: 'Thân máy', answer: 'OK', note: null }],
      },
    });
    await call(buyer.token, 'get', `${MEDIA}/listing/${row.id}/${row.photoId}`).expect(200);
    await call(buyer.token, 'get', `${MEDIA}/listing/${row.id}/${row.labelId}`).expect(404);
    await call(
      buyer.token,
      'get',
      `${MEDIA}/inspection/${row.report.bookingId}/${row.labelId}`,
    ).expect(404);
  });

  it('M1.4 giữ bộ lọc và không lặp hay sót qua trang khi có tin mới', async () => {
    const owner = await seller();
    const buyer = await actor();
    const query = {
      district,
      category: 'WASHER',
      grade: 'GOOD',
      minPrice: 500_000,
      maxPrice: 500_000,
      limit: 2,
    };
    const timestamps = [3, 2, 1].map((ms) => new Date(Date.UTC(2026, 0, 1) + ms));
    const expected = await Promise.all(
      timestamps.map((publishedAt) => listing(owner.id, { row: { publishedAt } })),
    );
    await listing(owner.id, { row: { category: 'FRIDGE' } });
    await listing(owner.id, { row: { askingPrice: 600_000 } });
    await listing(owner.id, { row: { askingPrice: 400_000 } });
    await listing(owner.id, { row: { district: `${district} khác` } });
    await listing(owner.id, { report: { grade: 'FAIR' } });
    const first = resaleMarketPageSchema.parse(
      (await call(buyer.token, 'get', MARKET).query(query).expect(200)).body,
    );
    await listing(owner.id);
    const second = resaleMarketPageSchema.parse(
      (
        await call(buyer.token, 'get', MARKET)
          .query({ ...query, cursor: first.nextCursor })
          .expect(200)
      ).body,
    );
    expect([...first.items, ...second.items].map(({ id }) => id)).toEqual(
      expected.map(({ id }) => id),
    );
    expect(second.nextCursor).toBeNull();
    await call(buyer.token, 'get', MARKET)
      .query({ cursor: 'invalid' })
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe('VALIDATION_FAILED');
      });
  });

  it('M1.5 job cũ bỏ qua phiếu mới, job giao lại chỉ ẩn và báo một lần', async () => {
    const owner = await seller();
    const old = await listing(owner.id, { report: { expiresAt: new Date(0) } });
    const current = await prisma.resaleInspection.create({
      data: {
        listingId: old.id,
        bookingId: randomUUID(),
        checklistTemplateId: templateId,
        itemSnapshot: {},
        addressSnapshot: {},
        grade: 'GOOD',
        issuedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    inspectionIds.push(current.id);
    await prisma.resaleListing.update({
      where: { id: old.id },
      data: { currentInspectionId: current.id },
    });
    const queue = worker.get<Queue>(getQueueToken('resale'));
    const addJob = (inspectionId: string) =>
      queue.add(
        'resale.report-expire',
        { listingId: old.id, inspectionId },
        { jobId: jobIdOf('resale.report-expire', inspectionId), delay: 86_400_000 },
      );
    const [oldJob, currentJob] = await Promise.all([addJob(old.report.id), addJob(current.id)]);
    const processor = worker.get(ReportExpiryProcessor);
    await processor.process(oldJob);
    await processor.process(currentJob);
    expect(await prisma.resaleListing.findUnique({ where: { id: old.id } })).toMatchObject({
      status: 'PUBLISHED',
    });
    await prisma.resaleInspection.update({
      where: { id: current.id },
      data: { expiresAt: new Date(0) },
    });
    await Promise.all([processor.process(currentJob), processor.process(currentJob)]);
    expect(await prisma.resaleListing.findUnique({ where: { id: old.id } })).toMatchObject({
      status: 'HIDDEN',
      hiddenReason: 'EXPIRED',
    });
    const events = await prisma.outboxEvent.findMany({
      where: { aggregateId: old.id, type: 'resale.listing_expired' },
    });
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({ sellerId: owner.id, listingId: old.id });
    expect(
      await prisma.resaleListingHistory.count({
        where: { listingId: old.id, reason: 'listing_expired' },
      }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { entityId: old.id, action: 'resale.listing_expired' },
      }),
    ).toBe(1);
    const emitter = worker.get(EventEmitter2);
    for (let i = 0; i < 2; i++)
      await emitter.emitAsync(events[0].type, events[0].payload, { eventId: events[0].id });
    await emitter.emitAsync(events[0].type, { listingId: old.id }, { eventId: randomUUID() });
    expect(
      await prisma.notification.count({ where: { userId: owner.id, type: events[0].type } }),
    ).toBe(1);
  });

  it('M1.6 ẩn và đăng lại cùng phiếu, giữ phí và chỉ hẹn một job', async () => {
    const owner = await seller();
    const buyer = await actor();
    const row = await listing(owner.id);
    await call(owner.token, 'post', `${OWN}/${row.id}/hide`).send({ reason: 'PAUSED' }).expect(200);
    await call(buyer.token, 'get', `${MARKET}/${row.id}`).expect(404);
    await call(owner.token, 'post', `${OWN}/${row.id}/publish`)
      .send({ askingPrice: 600_000 })
      .expect(200);
    const page = await call(owner.token, 'get', MARKET).query({ district }).expect(200);
    expect(resaleMarketPageSchema.parse(page.body).items).toMatchObject([
      { id: row.id, isMine: true, askingPrice: 600_000 },
    ]);
    expect(await prisma.resaleInspection.findMany({ where: { listingId: row.id } })).toMatchObject([
      { id: row.report.id, listingFee: 10_000 },
    ]);
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId: row.id, type: 'resale.listing_published' },
    });
    const emitter = worker.get(EventEmitter2);
    for (let i = 0; i < 2; i++)
      await emitter.emitAsync(event.type, event.payload, { eventId: event.id });
    const job = await worker
      .get<Queue>(getQueueToken('resale'))
      .getJob(jobIdOf('resale.report-expire', row.report.id));
    expect(job).toMatchObject({ data: { listingId: row.id, inspectionId: row.report.id } });
    expect((job?.timestamp ?? 0) + (job?.delay ?? 0)).toBeCloseTo(
      row.report.expiresAt!.getTime(),
      -2,
    );
  });

  it('M1.7 mọi route chợ yêu cầu JWT và vai trò CUSTOMER', async () => {
    const tech = await actor('TECHNICIAN');
    const id = randomUUID();
    for (const [method, path] of [
      ['get', MARKET],
      ['get', `${MARKET}/${id}`],
      ['post', `${MARKET}/${id}/phone`],
    ] as const) {
      await request(http)[method](path).expect(401);
      await call(tech.token, method, path).expect(403);
    }
  });

  it('M1.8 phân trang theo id khi nhiều tin có cùng thời điểm tới mili giây', async () => {
    const owner = await seller();
    const buyer = await actor();
    const publishedAt = new Date('2026-01-01T00:00:00.123Z');
    const rows = await Promise.all(
      Array.from({ length: 4 }, () => listing(owner.id, { row: { publishedAt } })),
    );
    const first = resaleMarketPageSchema.parse(
      (await call(buyer.token, 'get', MARKET).query({ district, limit: 2 }).expect(200)).body,
    );
    const second = resaleMarketPageSchema.parse(
      (
        await call(buyer.token, 'get', MARKET)
          .query({ district, limit: 2, cursor: first.nextCursor })
          .expect(200)
      ).body,
    );
    const items = [...first.items, ...second.items];
    expect(items.map(({ id }) => id)).toEqual(
      rows
        .map(({ id }) => id)
        .sort()
        .reverse(),
    );
    expect(items.map((item) => item.publishedAt)).toEqual(Array(4).fill(publishedAt.toISOString()));
    expect(second.nextCursor).toBeNull();
  });

  it('M1.9 khởi động AppModule và WorkerModule với thành phần của chợ', async () => {
    const buyer = await actor();
    await call(buyer.token, 'get', MARKET).query({ district }).expect(200);
    expect(worker.get(ReportExpiryProcessor)).toBeInstanceOf(ReportExpiryProcessor);
    expect(worker.get<Queue>(getQueueToken('resale')).name).toBe('resale');
  });
});
