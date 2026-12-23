/**
 * Layer e2e: kiểm luồng HTTP và listener worker của resale (spec §4.1–§8).
 * Fixture tự tạo dữ liệu catalog, tài khoản và lịch; kho ảnh giả và outbox giao bằng tay.
 */
import { randomInt, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { BookingStatus, ResaleListing, UserRole } from '@homecare/shared';
import {
  signVnpParams,
  type CreatePaymentResponse,
  type TechnicianInspection,
} from '@homecare/shared';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModule } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppConfig } from '../src/common/config/app-config';
import { AuditService } from '../src/common/audit/audit.service';
import {
  catalogSettings,
  checklistTemplates,
  services,
} from '../src/common/bootstrap/catalog-data';
import { OutboxRelay } from '../src/common/outbox/outbox.relay';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { WorkerHost } from '../src/infra/queue';
import { StorageService } from '../src/infra/storage';
import { TokenService } from '../src/modules/identity';
import { NotificationDispatcher } from '../src/modules/notifications/processor/notification.dispatcher';
import { dispatchCandidates } from '../src/modules/technician';
import { WorkerModule } from '../src/worker.module';

const API = '/api/v1';
const LISTINGS = '/resale/my/listings';
const PRIVATE_LINE = 'Địa chỉ riêng 319';
const PRIVATE_PHONE = '0912345678';
const PRIVATE_SERIAL = 'RSL-PRIVATE-SERIAL';

interface Actor {
  id: string;
  token: string;
}

describe('Resale (e2e)', () => {
  let app: NestExpressApplication;
  let worker: TestingModule;
  let http: Server;
  let prisma: PrismaService;
  let serviceId: string;
  const objects = new Map<string, Buffer>();
  let onHead: ((key: string) => Promise<void>) | undefined;
  const head = jest.fn(async (key: string) => {
    if (onHead) await onHead(key);
    const bytes = objects.get(key);
    return bytes ? { size: bytes.length, contentType: 'image/jpeg' } : null;
  });
  const read = jest.fn(async (key: string) => {
    const bytes = objects.get(key);
    if (!bytes) throw new Error('Thiếu ảnh fixture');
    return bytes;
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue({
        head,
        read,
        // §6.1: ảnh trước/sau đi qua HTTP thật; fixture thay phần ký URL của kho ảnh.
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

    // Catalog của fixture có đủ cấu hình định giá và phiên bản checklist, kể cả DB chưa seed.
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
      if (code === 'inspection-washer') serviceId = service.id;
      const template = checklistTemplates.find(({ serviceCode }) => serviceCode === code);
      if (!template) throw new Error('Thiếu mẫu phiếu kiểm định cho fixture');
      await prisma.checklistTemplate.upsert({
        where: { serviceId_version: { serviceId: service.id, version: 1 } },
        create: {
          serviceId: service.id,
          version: 1,
          items: { create: template.items },
        },
        update: {},
      });
    }

    // Nạp WorkerModule thật để kiểm listener; tắt relay định kỳ để test quyết định thứ tự giao.
    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(WorkerHost)
      .useValue({})
      .compile();
    worker.useLogger(false);
    await worker.init();
    worker.get(OutboxRelay).onApplicationShutdown();
    worker.get(NotificationDispatcher).onApplicationShutdown();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await worker?.close();
    await app?.close();
  });

  async function actor(
    role: UserRole,
    skills: ('INSPECTION' | 'REPAIR')[] = [],
    area = 'Quận kiểm thử',
  ) {
    const user = await prisma.user.create({
      data: {
        email: `b1-${randomUUID()}@example.com`,
        fullName: 'Người dùng kiểm thử đồ cũ',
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

  const call = (who: Actor, method: 'get' | 'post' | 'patch', path: string) =>
    request(http)
      [method](API + path)
      .set('Authorization', `Bearer ${who.token}`);
  const photo = (seller: Actor) => {
    const key = `resale/listings/${seller.id}/${randomUUID()}.jpg`;
    objects.set(key, Buffer.from('ảnh fixture'));
    return key;
  };
  const payload = (seller: Actor) => ({
    category: 'WASHER',
    brand: 'LG',
    model: 'WM-1',
    purchaseYear: 2020,
    warrantyUntil: '2030-01-01',
    hasInvoice: true,
    photoKeys: [photo(seller)],
  });

  async function scenario() {
    const seller = await actor('CUSTOMER');
    const body = payload(seller);
    const res = await call(seller, 'post', LISTINGS).send(body).expect(201);
    const listing = res.body as ResaleListing;
    const address = await prisma.address.create({
      data: {
        userId: seller.id,
        label: PRIVATE_PHONE,
        line1: PRIVATE_LINE,
        ward: 'Phường 1',
        district: 'Quận 1',
        city: 'TP.HCM',
        lat: 10.78,
        lng: 106.7,
      },
    });
    return { seller, listing, body, address };
  }

  type Scenario = Awaited<ReturnType<typeof scenario>>;
  const bookingInput = (s: Scenario) => ({
    addressId: s.address.id,
    scheduledStart: new Date(Date.now() + 86_400_000).toISOString(),
  });
  const book = (s: Scenario, key = randomUUID(), body = bookingInput(s), who = s.seller) =>
    call(who, 'post', `${LISTINGS}/${s.listing.id}/inspections`)
      .set('Idempotency-Key', key)
      .send(body);
  const patch = (s: Scenario, body: object) =>
    call(s.seller, 'patch', `${LISTINGS}/${s.listing.id}`).send(body);
  const row = (s: Scenario) =>
    prisma.resaleListing.findUniqueOrThrow({ where: { id: s.listing.id } });
  const booked = async (s: Scenario) => {
    const response = await book(s).expect(201);
    return (response.body as { bookingId: string }).bookingId;
  };

  // Giao payload hợp đồng booking qua worker thật, chọn được cả thứ tự giao trễ và giao lặp.
  async function terminal(
    bookingId: string,
    to: Extract<BookingStatus, 'COMPLETED' | 'CANCELLED'>,
  ) {
    const event = await prisma.$transaction(async (tx) => {
      const booking = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: to,
          version: { increment: 1 },
          ...(to === 'COMPLETED' ? { paymentStatus: 'PAID' } : {}),
        },
      });
      return tx.outboxEvent.create({
        data: {
          type: 'booking.status_changed',
          aggregateType: 'booking',
          aggregateId: bookingId,
          payload: {
            bookingId,
            from: to === 'COMPLETED' ? 'WORK_DONE' : 'PENDING_DISPATCH',
            to,
            actorId: null,
            actorRole: 'SYSTEM',
            version: booking.version,
            technicianId: booking.technicianId,
            customerId: booking.customerId,
          },
        },
      });
    });
    return () =>
      worker.get(EventEmitter2).emitAsync(event.type, event.payload, { eventId: event.id });
  }

  // Dựng sẵn phiếu đã nộp để kiểm riêng bước phát hành; luồng nộp thật nằm ở nhóm test cuối.
  async function submitted(bookingId: string, grade: 'GOOD' | 'FAILED' | 'INCONCLUSIVE' = 'GOOD') {
    return prisma.resaleInspection.update({
      where: { bookingId },
      data: {
        grade,
        serial: PRIVATE_SERIAL,
        submittedAt: new Date(),
        expiresAt: new Date(Date.now() + 30 * 86_400_000),
        results: [
          { code: 'papers.warranty', answer: 'OK' },
          { code: 'papers.invoice', answer: 'OK' },
        ],
      },
    });
  }

  it('boots API and worker and returns configured options', async () => {
    const seller = await actor('CUSTOMER');
    const response = await call(seller, 'get', '/resale/options').expect(200);
    expect(response.body).toEqual(
      ['WASHER', 'FRIDGE'].map((category) => ({
        category,
        inspectionFee: 150_000,
        platformFee: 15_000,
        listingFee: 10_000,
        durationMin: 120,
      })),
    );
    expect(worker.get(EventEmitter2).listenerCount('booking.status_changed')).toBeGreaterThan(0);
  });

  // §6.7: chỉ chen giao dịch khi đúng ảnh đã tới kho, luôn nhả kho kể cả khi khóa bị timeout.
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

  const blockSeller = (admin: Actor, s: Scenario) =>
    call(admin, 'post', `/admin/resale/users/${s.seller.id}/block`)
      .send({ reason: 'Kiểm tra khóa tài khoản khi sửa ảnh tin đăng' })
      .expect(204);

  it('C6 sửa ảnh không giữ khóa tin trong lúc chờ kho', async () => {
    const s = await scenario();
    const key = photo(s.seller);
    const res = await duringHead(key, patch(s, { photoKeys: [key] }), async () => {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '1s'`;
        expect(
          await tx.$queryRaw`SELECT id FROM resale_listings WHERE id = ${s.listing.id}::uuid FOR UPDATE`,
        ).toEqual([{ id: s.listing.id }]);
      });
    });
    expect(res.status).toBe(200);
    expect((await row(s)).photoKeys).toEqual([key]);
  });

  it('C7 sai chủ, bị khóa hoặc đang kiểm định đều được báo trước lỗi ảnh', async () => {
    const s = await scenario();
    const other = await actor('CUSTOMER');
    const invalid = { photoKeys: ['anh-sai.jpg'] };
    head.mockClear();
    const denied = await call(other, 'patch', `${LISTINGS}/${s.listing.id}`)
      .send(invalid)
      .expect(404);
    expect(denied.body).toMatchObject({ code: 'NOT_FOUND' });
    await booked(s);
    expect((await patch(s, invalid).expect(409)).body).toMatchObject({
      code: 'RESALE_INVALID_TRANSITION',
    });
    await blockSeller(await actor('ADMIN'), s);
    expect((await patch(s, invalid).expect(403)).body).toMatchObject({
      code: 'RESALE_BLOCKED_USER',
    });
    expect(head).not.toHaveBeenCalled();
  });

  it('C7 người bán bị khóa khi chờ kho thì không sửa tin hay ghi lịch sử', async () => {
    const s = await scenario();
    const admin = await actor('ADMIN');
    const key = photo(s.seller);
    const history = () =>
      prisma.resaleListingHistory.findMany({ where: { listingId: s.listing.id } });
    const before = await row(s);
    const previous = await history();
    const res = await duringHead(key, patch(s, { photoKeys: [key] }), async () => {
      await blockSeller(admin, s);
    });
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'RESALE_BLOCKED_USER' });
    expect(await row(s)).toEqual(before);
    expect(await history()).toEqual(previous);
  });

  // §6.7: guard đã cho qua trước khi khóa tài khoản, nên chỉ giao dịch ghi mới chặn được.
  it('§6.7 tài khoản người bán bị khóa khi chờ kho thì 403, hồ sơ không đổi', async () => {
    const s = await scenario();
    const key = photo(s.seller);
    const history = () =>
      prisma.resaleListingHistory.findMany({ where: { listingId: s.listing.id } });
    const before = await row(s);
    const previous = await history();
    const res = await duringHead(key, patch(s, { photoKeys: [key] }), async () => {
      await prisma.user.update({ where: { id: s.seller.id }, data: { status: 'LOCKED' } });
    });
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({
      code: 'AUTH_ACCOUNT_LOCKED',
      message: 'Tài khoản đã bị khóa. Vui lòng liên hệ hỗ trợ',
    });
    expect(await row(s)).toEqual(before);
    expect(await history()).toEqual(previous);
  });

  it('rejects unauthenticated, wrong-role, and wrong-owner access before storage', async () => {
    const s = await scenario();
    const other = await actor('CUSTOMER');
    const tech = await actor('TECHNICIAN');
    const path = `${LISTINGS}/${s.listing.id}`;
    const media = `/resale/media/listing/${s.listing.id}/${s.listing.photos[0]}`;
    await request(http)
      .get(API + LISTINGS)
      .expect(401);
    await call(tech, 'post', LISTINGS).send(s.body).expect(403);
    await call(other, 'get', path).expect(404);
    await call(other, 'patch', path).send({ model: 'Khác' }).expect(404);
    await call(other, 'get', media).expect(404);
    await call(s.seller, 'get', `/resale/media/listing/${s.listing.id}/${randomUUID()}`).expect(
      404,
    );
    await book(s, randomUUID(), bookingInput(s), other).expect(404);
    expect(read).not.toHaveBeenCalled();
    expect((await call(other, 'get', LISTINGS).expect(200)).body).toEqual([]);
    const newer = (await call(s.seller, 'post', LISTINGS).send(s.body).expect(201))
      .body as ResaleListing;
    expect((await call(s.seller, 'get', LISTINGS).expect(200)).body).toMatchObject([
      { id: newer.id },
      { id: s.listing.id },
    ]);
  });

  it('rejects unknown fields, invalid photo counts, foreign keys and corrupt images', async () => {
    const seller = await actor('CUSTOMER');
    const body = payload(seller);
    for (const invalid of [
      { ...body, status: 'READY' },
      { ...body, photoKeys: [] },
      { ...body, photoKeys: Array.from({ length: 7 }, () => photo(seller)) },
    ])
      await call(seller, 'post', LISTINGS).send(invalid).expect(400);
    const other = await actor('CUSTOMER');
    const foreign = await call(seller, 'post', LISTINGS)
      .send({ ...body, photoKeys: [photo(other)] })
      .expect(400);
    expect(foreign.body).toMatchObject({ code: 'RESALE_PHOTO_INVALID' });
    expect(head).not.toHaveBeenCalled();
    await call(seller, 'post', '/resale/photos')
      .attach('photo', Buffer.from('hỏng'), 'bad.jpg')
      .expect(400);
  });

  it('returns sanitized JPEG without EXIF', async () => {
    const seller = await actor('CUSTOMER');
    const source = await sharp({
      create: { width: 20, height: 30, channels: 3, background: '#fff' },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect((await sharp(source).metadata()).exif).toBeDefined();
    const upload = await call(seller, 'post', '/resale/photos')
      .attach('photo', source, 'machine.jpg')
      .expect(201);
    const result = await call(seller, 'post', LISTINGS)
      .send({ ...payload(seller), photoKeys: [(upload.body as { photoKey: string }).photoKey] })
      .expect(201);
    const listing = result.body as ResaleListing;
    const response = await call(
      seller,
      'get',
      `/resale/media/listing/${listing.id}/${listing.photos[0]}`,
    ).expect(200);
    const metadata = await sharp(response.body as Buffer).metadata();
    expect(metadata).toMatchObject({ format: 'jpeg', width: 30, height: 20 });
    expect(metadata.exif).toBeUndefined();
  });

  it.each(['category', 'brand', 'model', 'photoKeys'] as const)(
    'invalidates READY report on %s change',
    async (field) => {
      const s = await scenario();
      const bookingId = await booked(s);
      const report = await submitted(bookingId);
      await (
        await terminal(bookingId, 'COMPLETED')
      )();
      const changes = {
        category: 'FRIDGE',
        brand: 'Samsung',
        model: 'WM-2',
        photoKeys: [photo(s.seller)],
      };
      await patch(s, { [field]: changes[field] }).expect(200);
      expect(await row(s)).toMatchObject({ status: 'DRAFT', currentInspectionId: null });
      expect(
        (await prisma.resaleInspection.findUniqueOrThrow({ where: { id: report.id } }))
          .invalidatedAt,
      ).toBeInstanceOf(Date);
    },
  );

  it.each(['BLOCKED', 'HIDDEN'] as const)(
    'invalidates the report on identity change from %s',
    async (status) => {
      const s = await scenario();
      const bookingId = await booked(s);
      const report = await submitted(bookingId, status === 'BLOCKED' ? 'FAILED' : 'GOOD');
      await (
        await terminal(bookingId, 'COMPLETED')
      )();
      if (status === 'HIDDEN')
        await prisma.resaleListing.update({
          where: { id: s.listing.id },
          data: { status, hiddenReason: 'PAUSED' },
        });
      await patch(s, { model: 'WM-2' }).expect(200);
      expect(await row(s)).toMatchObject({ status: 'DRAFT', currentInspectionId: null });
      expect(
        (await prisma.resaleInspection.findUniqueOrThrow({ where: { id: report.id } }))
          .invalidatedAt,
      ).toBeInstanceOf(Date);
    },
  );

  it.each([{ purchaseYear: 2021 }, { warrantyUntil: null }, { hasInvoice: false }])(
    'keeps READY and clears both checks on paper change %j',
    async (change) => {
      const s = await scenario();
      const bookingId = await booked(s);
      const report = await submitted(bookingId);
      await (
        await terminal(bookingId, 'COMPLETED')
      )();
      expect(await row(s)).toMatchObject({ warrantyVerified: true, invoiceVerified: true });
      await patch(s, s.body).expect(200);
      expect(await row(s)).toMatchObject({
        currentInspectionId: report.id,
        warrantyVerified: true,
        invoiceVerified: true,
      });
      await patch(s, change).expect(200);
      expect(await row(s)).toMatchObject({
        status: 'READY',
        currentInspectionId: report.id,
        warrantyVerified: false,
        invoiceVerified: false,
      });
      expect(
        (await prisma.resaleInspection.findUniqueOrThrow({ where: { id: report.id } }))
          .invalidatedAt,
      ).toBeNull();
    },
  );

  it('rejects all inspecting edits and published item edits, accepts published price in range', async () => {
    const s = await scenario();
    const bookingId = await booked(s);
    for (const change of [
      {},
      { model: 'WM-2' },
      { purchaseYear: 2021 },
      { askingPrice: 100_000 },
    ]) {
      const response = await patch(s, change).expect(409);
      expect(response.body).toMatchObject({ code: 'RESALE_INVALID_TRANSITION' });
    }
    await submitted(bookingId);
    await (
      await terminal(bookingId, 'COMPLETED')
    )();
    await prisma.resaleListing.update({
      where: { id: s.listing.id },
      data: { status: 'PUBLISHED' },
    });
    await patch(s, { model: 'WM-2' }).expect(409);
    await patch(s, { askingPrice: 99_999 }).expect(400);
    await patch(s, { askingPrice: 50_000_001 }).expect(400);
    expect((await patch(s, { askingPrice: 100_000 }).expect(200)).body).toMatchObject({
      askingPrice: 100_000,
    });
  });

  it('books atomically with a matching checklist and replays the same key', async () => {
    const s = await scenario();
    const key = randomUUID();
    const input = bookingInput(s);
    const first = await book(s, key, input).expect(201);
    await book(s, key, input).expect(201).expect('Idempotent-Replayed', 'true').expect(first.body);
    const bookingId = (first.body as { bookingId: string }).bookingId;
    const report = await prisma.resaleInspection.findUniqueOrThrow({ where: { bookingId } });
    const booking = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
    expect(await row(s)).toMatchObject({ status: 'INSPECTING', currentInspectionId: report.id });
    expect(booking).toMatchObject({ status: 'PENDING_DISPATCH', total: 165_000 });
    expect(report.checklistTemplateId).toBeTruthy();
    expect(report.checklistTemplateId).toBe(booking.checklistTemplateId);
    expect(report.itemSnapshot).toEqual(s.body);
    expect(report.addressSnapshot).toEqual({
      ward: 'Phường 1',
      district: 'Quận 1',
      city: 'TP.HCM',
    });
    expect(await prisma.booking.count({ where: { customerId: s.seller.id } })).toBe(1);
  });

  it('rejects foreign addresses, overdue debt, missing keys and public inspection booking', async () => {
    const s = await scenario();
    const other = await scenario();
    await call(s.seller, 'post', `${LISTINGS}/${s.listing.id}/inspections`)
      .send(bookingInput(s))
      .expect(400);
    await book(s, randomUUID(), { ...bookingInput(s), addressId: other.address.id }).expect(404);
    await call(s.seller, 'post', '/bookings')
      .set('Idempotency-Key', randomUUID())
      .send({ ...bookingInput(s), serviceId })
      .expect(404);
    await prisma.customerDebt.create({
      data: {
        customerId: s.seller.id,
        bookingId: randomUUID(),
        kind: 'UNPAID_SERVICE',
        amount: 150_000,
      },
    });
    expect((await book(s).expect(409)).body).toMatchObject({ code: 'CUSTOMER_DEBT_OVERDUE' });
    expect(await row(s)).toMatchObject({ status: 'DRAFT', currentInspectionId: null });
    expect(await prisma.booking.count({ where: { customerId: s.seller.id } })).toBe(0);
  });

  it('rolls back booking, report, history and outbox on a late write failure', async () => {
    const s = await scenario();
    const audit = app.get(AuditService);
    const record = audit.record.bind(audit);
    jest.spyOn(audit, 'record').mockImplementation((entry, tx) => {
      if (entry.entityId === s.listing.id) throw new Error('Lỗi ghi audit kiểm thử');
      return record(entry, tx);
    });
    await book(s).expect(500);
    expect(await row(s)).toMatchObject({ status: 'DRAFT', currentInspectionId: null });
    expect(await prisma.booking.count({ where: { customerId: s.seller.id } })).toBe(0);
    expect(await prisma.resaleInspection.count({ where: { listingId: s.listing.id } })).toBe(0);
    expect(await prisma.resaleListingHistory.count({ where: { listingId: s.listing.id } })).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: {
          OR: [
            { aggregateId: s.listing.id, type: 'resale.inspection_booked' },
            { payload: { path: ['customerId'], equals: s.seller.id } },
          ],
        },
      }),
    ).toBe(0);
  });

  it('allows only one of two simultaneous bookings with distinct keys', async () => {
    const s = await scenario();
    const results = await Promise.all([book(s), book(s)]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(results.find(({ status }) => status === 409)?.body).toMatchObject({
      code: 'RESALE_INVALID_TRANSITION',
    });
    expect(await prisma.booking.count({ where: { customerId: s.seller.id } })).toBe(1);
    expect(await prisma.resaleInspection.count({ where: { listingId: s.listing.id } })).toBe(1);
  });

  it('keeps the snapshot consistent when an edit races a booking', async () => {
    const s = await scenario();
    const [booking, edit] = await Promise.all([book(s), patch(s, { model: 'WM-2' })]);
    expect(booking.status).toBe(201);
    expect([200, 409]).toContain(edit.status);
    if (edit.status === 409) {
      expect(edit.body).toMatchObject({ code: 'RESALE_INVALID_TRANSITION' });
    }
    const report = await prisma.resaleInspection.findUniqueOrThrow({
      where: { bookingId: (booking.body as { bookingId: string }).bookingId },
    });
    const current = await row(s);
    expect(current).toMatchObject({
      status: 'INSPECTING',
      model: edit.status === 200 ? 'WM-2' : 'WM-1',
    });
    expect(report.itemSnapshot).toMatchObject({ model: current.model });
  });

  it('dispatchCandidates selects only inspection-skilled technicians', async () => {
    const area = `b1 ${randomUUID()}`;
    const qualified = await actor('TECHNICIAN', ['INSPECTION'], area);
    await actor('TECHNICIAN', ['REPAIR'], area);
    expect(
      (await dispatchCandidates(prisma, 'INSPECTION', area)).map(({ userId }) => userId),
    ).toEqual([qualified.id]);
  });

  it.each(['READY', 'HIDDEN'] as const)(
    'cancels a reinspection from %s and ignores stale events',
    async (status) => {
      const s = await scenario();
      const first = await booked(s);
      await submitted(first);
      const oldCompleted = await terminal(first, 'COMPLETED');
      await oldCompleted();
      if (status === 'HIDDEN')
        await prisma.resaleListing.update({
          where: { id: s.listing.id },
          data: { status, hiddenReason: 'PAUSED' },
        });
      const second = await booked(s);
      const cancel = await terminal(second, 'CANCELLED');
      await cancel();
      expect(await row(s)).toMatchObject({ status: 'DRAFT', currentInspectionId: null });
      const third = await booked(s);
      await Promise.all([oldCompleted(), cancel(), cancel()]);
      const report = await prisma.resaleInspection.findUniqueOrThrow({
        where: { bookingId: third },
      });
      expect(await row(s)).toMatchObject({ status: 'INSPECTING', currentInspectionId: report.id });
      expect(
        await prisma.resaleListingHistory.count({
          where: { listingId: s.listing.id, to: 'DRAFT', from: 'INSPECTING' },
        }),
      ).toBe(1);
    },
  );

  it.each(['GOOD', 'FAILED', 'INCONCLUSIVE'] as const)(
    'issues %s once and excludes PII from audit and outbox',
    async (grade) => {
      const s = await scenario();
      const bookingId = await booked(s);
      await submitted(bookingId, grade);
      const complete = await terminal(bookingId, 'COMPLETED');
      await complete();
      const report = await prisma.resaleInspection.findUniqueOrThrow({ where: { bookingId } });
      await Promise.all([complete(), complete()]);
      expect(report.issuedAt).toBeInstanceOf(Date);
      expect(
        (await prisma.resaleInspection.findUniqueOrThrow({ where: { bookingId } })).issuedAt,
      ).toEqual(report.issuedAt);
      const status = grade === 'GOOD' ? 'READY' : 'BLOCKED';
      expect(await row(s)).toMatchObject({ status });
      expect(
        await prisma.resaleListingHistory.count({ where: { listingId: s.listing.id, to: status } }),
      ).toBe(1);
      const ids = [bookingId, s.listing.id, report.id];
      const audits = await prisma.auditLog.findMany({ where: { entityId: { in: ids } } });
      const events = await prisma.outboxEvent.findMany({ where: { aggregateId: { in: ids } } });
      expect(audits.length).toBeGreaterThan(0);
      expect(events.length).toBeGreaterThan(0);
      for (const privateValue of [PRIVATE_LINE, PRIVATE_PHONE, PRIVATE_SERIAL]) {
        expect(JSON.stringify([audits, events])).not.toContain(privateValue);
      }
    },
  );

  it('serves snapshot photos and the machine label only to booking viewers', async () => {
    const s = await scenario();
    const bookingId = await booked(s);
    const assigned = await actor('TECHNICIAN');
    const wrong = await actor('TECHNICIAN');
    const admin = await actor('ADMIN');
    await prisma.booking.update({ where: { id: bookingId }, data: { technicianId: assigned.id } });
    const label = randomUUID();
    const labelPhotoKey = `resale/inspections/${bookingId}/${label}.jpg`;
    objects.set(labelPhotoKey, Buffer.from('nhãn máy'));
    await prisma.resaleInspection.update({ where: { bookingId }, data: { labelPhotoKey } });
    await call(
      assigned,
      'get',
      `/resale/media/listing/${s.listing.id}/${s.listing.photos[0]}`,
    ).expect(200);
    read.mockClear();
    await prisma.resaleListing.update({
      where: { id: s.listing.id },
      data: { photoKeys: [photo(s.seller)] },
    });
    const base = `/resale/media/inspection/${bookingId}`;
    await call(wrong, 'get', `${base}/${s.listing.photos[0]}`).expect(404);
    await call(wrong, 'get', `/resale/inspections/${bookingId}`).expect(404);
    await call(assigned, 'get', `${base}/${randomUUID()}`).expect(404);
    expect(read).not.toHaveBeenCalled();
    await call(assigned, 'get', `/resale/inspections/${bookingId}`).expect(200);
    await call(assigned, 'get', `${base}/${s.listing.photos[0]}`).expect(200);
    await call(s.seller, 'get', `${base}/${label}`).expect(200);
    await call(admin, 'get', `${base}/${label}`).expect(200);
  });

  describe('report and publishing', () => {
    const note = 'Ghi chú riêng cần giữ trong phiếu';
    const publish = (s: Scenario, who = s.seller) =>
      call(who, 'post', `${LISTINGS}/${s.listing.id}/publish`).send({ askingPrice: 500_000 });
    const hide = (s: Scenario, who = s.seller) =>
      call(who, 'post', `${LISTINGS}/${s.listing.id}/hide`).send({ reason: 'SOLD' });
    const png = () =>
      sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } })
        .png()
        .toBuffer();
    const postWithKey = (who: Actor, path: string, body: object, key = randomUUID()) =>
      call(who, 'post', path).set('Idempotency-Key', key).send(body);
    const setPhone = (seller: Actor) =>
      prisma.user.update({
        where: { id: seller.id },
        data: { phone: `09${randomInt(10_000_000, 100_000_000)}` },
      });
    const getBooking = (id: string) => prisma.booking.findUniqueOrThrow({ where: { id } });
    const deliver = async (aggregateId: string, type: string) => {
      const event = await prisma.outboxEvent.findFirstOrThrow({
        where: { aggregateId, type },
        orderBy: { createdAt: 'desc' },
      });
      await worker.get(EventEmitter2).emitAsync(type, event.payload, { eventId: event.id });
    };

    // §6.1: phát sự kiện thật của lịch để điều phối, rồi cho KTV đi qua từng bước HTTP.
    async function arrive(s: Scenario, voucherCode?: string) {
      const area = `RSL-${randomUUID()}`;
      const tech = await actor('TECHNICIAN', ['INSPECTION'], area);
      await prisma.address.update({ where: { id: s.address.id }, data: { district: area } });
      // KTV chỉ được lên đường trong 3 giờ trước hẹn, còn đặt lịch phải cách hiện tại ít nhất 2 giờ.
      const scheduledStart = new Date(Date.now() + 2.5 * 3_600_000).toISOString();
      const input = { ...bookingInput(s), scheduledStart, voucherCode };
      const bookedResponse = await book(s, randomUUID(), input).expect(201);
      const { bookingId } = bookedResponse.body as { bookingId: string };
      await deliver(bookingId, 'booking.created');
      expect(await prisma.dispatchOffer.findFirstOrThrow({ where: { bookingId } })).toMatchObject({
        technicianId: tech.id,
        status: 'PENDING',
      });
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
      return {
        tech,
        bookingId,
        inspection: `/resale/inspections/${bookingId}`,
        job,
        start: () => status('IN_PROGRESS'),
      };
    }

    type Visit = Awaited<ReturnType<typeof arrive>>;
    async function reportInput(v: Visit, failed = false) {
      const detail = await call(v.tech, 'get', v.inspection).expect(200);
      const { checklist } = detail.body as TechnicianInspection;
      const image = await call(v.tech, 'post', v.inspection + '/photos')
        .attach('photo', await png(), 'label.png')
        .expect(201);
      return {
        results: checklist.map(({ code }) => ({
          code,
          answer: failed && code === 'safety.power-cord' ? 'DEFECT' : 'OK',
          ...(code === 'safety.power-cord' ? { note } : {}),
        })),
        serial: PRIVATE_SERIAL + v.bookingId,
        labelPhotoKey: (image.body as { photoKey: string }).photoKey,
      };
    }

    // §6.1: gửi ảnh đúng phiên bản sau khi nộp phiếu vì cộng phí có thể đổi version. Kèm ba mục kiểm chung
    // của HC-122, vì kiểm định cũng phải tick đủ như dịch vụ khác.
    async function workPhotos(v: Visit) {
      const image = await png();
      const keys = [];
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

    it('C6 nộp phiếu lần đầu không giữ khóa lịch trong lúc chờ kho', async () => {
      const v = await arrive(await scenario());
      await v.start();
      const input = await reportInput(v);
      const send = postWithKey(v.tech, v.inspection + '/report', input);
      const res = await duringHead(input.labelPhotoKey, send, async () => {
        await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '1s'`;
          expect(
            await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${v.bookingId}::uuid FOR UPDATE`,
          ).toEqual([{ id: v.bookingId }]);
        });
      });
      expect(res.status).toBe(201);
    });

    it('C7 sai thợ, chưa bắt đầu và đã nộp đều được báo trước lỗi ảnh nhãn', async () => {
      const v = await arrive(await scenario());
      const input = await reportInput(v);
      const path = v.inspection + '/report';
      const invalid = (who: Actor) =>
        postWithKey(who, path, { ...input, labelPhotoKey: 'anh-sai.jpg' });
      head.mockClear();
      expect((await invalid(await actor('TECHNICIAN')).expect(404)).body).toMatchObject({
        code: 'NOT_FOUND',
      });
      expect((await invalid(v.tech).expect(409)).body).toMatchObject({
        code: 'BOOKING_INVALID_TRANSITION',
      });
      expect(head).not.toHaveBeenCalled();
      await v.start();
      await postWithKey(v.tech, path, input).expect(201);
      head.mockClear();
      expect((await invalid(v.tech).expect(409)).body).toMatchObject({
        code: 'RESALE_REPORT_EXISTS',
      });
      expect(head).not.toHaveBeenCalled();
    });

    it('C7 đổi thợ khi chờ kho thì không ghi phiếu, phí hay lịch sử', async () => {
      const s = await scenario();
      const v = await arrive(s);
      await v.start();
      const input = await reportInput(v);
      const other = await actor('TECHNICIAN', ['INSPECTION']);
      const where = { bookingId: v.bookingId };
      const snapshot = async () => ({
        report: await prisma.resaleInspection.findUniqueOrThrow({ where }),
        booking: await getBooking(v.bookingId),
        history: await prisma.bookingStatusHistory.findMany({ where, orderBy: { id: 'asc' } }),
        listingHistory: await prisma.resaleListingHistory.findMany({
          where: { listingId: s.listing.id },
          orderBy: { id: 'asc' },
        }),
      });
      const before = await snapshot();
      const send = postWithKey(v.tech, v.inspection + '/report', input);
      const res = await duringHead(input.labelPhotoKey, send, async () => {
        await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '1s'`;
          await tx.booking.update({ where: { id: v.bookingId }, data: { technicianId: other.id } });
        });
      });
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ code: 'NOT_FOUND' });
      expect(await snapshot()).toEqual({
        ...before,
        booking: { ...before.booking, technicianId: other.id, updatedAt: expect.any(Date) },
      });
    });

    it('enforces assignment, role, state, strict report, serial and stored photo', async () => {
      const s = await scenario();
      const v = await arrive(s);
      const input = await reportInput(v);
      const foreignBookingId = await booked(await scenario());
      const foreignPhotoKey = input.labelPhotoKey.replace(v.bookingId, foreignBookingId);
      objects.set(foreignPhotoKey, await png());
      const send = (body: object, who = v.tech) => postWithKey(who, v.inspection + '/report', body);
      for (const [who, status] of [
        [await actor('TECHNICIAN'), 404],
        [s.seller, 403],
        [await actor('ADMIN'), 403],
      ] as const) {
        await call(who, 'get', v.inspection).expect(status);
        await call(who, 'post', v.inspection + '/photos')
          .attach('photo', await png(), 'label.png')
          .expect(status);
        await send(input, who).expect(status);
      }
      expect((await send(input).expect(409)).body).toMatchObject({
        code: 'BOOKING_INVALID_TRANSITION',
      });
      await v.start();
      for (const body of [
        { ...input, grade: 'GOOD' },
        { ...input, serial: undefined },
        {
          ...input,
          results: input.results.map((item) =>
            item.code === 'identity.serial' ? { ...item, answer: 'NOT_TESTED', note } : item,
          ),
        },
        { ...input, labelPhotoKey: foreignPhotoKey },
        { ...input, labelPhotoKey: `resale/inspections/${v.bookingId}/${randomUUID()}.jpg` },
      ])
        await send(body).expect(400);
    });

    it('blocks work done until submission and charges once for parallel reports', async () => {
      const v = await arrive(await scenario());
      await v.start();
      const rejected = await call(v.tech, 'post', v.job + '/report')
        .send(await workPhotos(v))
        .expect(400);
      expect(rejected.body).toMatchObject({ code: 'BOOKING_GUARD_FAILED' });
      const input = await reportInput(v);
      const keys = [randomUUID(), randomUUID()];
      const responses = await Promise.all(
        keys.map((key) => postWithKey(v.tech, v.inspection + '/report', input, key)),
      );
      expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect(responses.find(({ status }) => status === 409)?.body).toMatchObject({
        code: 'RESALE_REPORT_EXISTS',
      });
      const winner = responses.findIndex(({ status }) => status === 201);
      await postWithKey(v.tech, v.inspection + '/report', input, keys[winner])
        .expect(201)
        .expect('Idempotent-Replayed', 'true')
        .expect(responses[winner].body);
      expect(await getBooking(v.bookingId)).toMatchObject({ total: 175_000, platformFee: 25_000 });
      const done = await call(v.tech, 'post', v.job + '/report')
        .send(await workPhotos(v))
        .expect(201);
      expect(done.body).toMatchObject({ status: 'WORK_DONE' });
    });

    // §6.4: dùng IPN ký như sandbox hoặc lệnh thu tiền thật; ledger chạy từ outbox đã commit.
    async function pay(v: Visit, seller: Actor, method: string, total: number) {
      if (method === 'cash') {
        const cash = await postWithKey(v.tech, '/payments/cash/collected', {
          bookingId: v.bookingId,
        }).expect(201);
        expect(cash.body).toMatchObject({ amount: total });
        const { paymentId } = cash.body as { paymentId: string };
        expect(await prisma.technicianLedgerEntry.findMany({ where: { paymentId } })).toEqual([
          expect.objectContaining({
            kind: 'CASH_SETTLEMENT',
            amount: -55_000,
            technicianId: v.tech.id,
          }),
        ]);
        return paymentId;
      }
      const created = await postWithKey(seller, '/payments', {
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
      ).toMatchObject({ technicianId: v.tech.id, amount: 120_000 });
      return payment.paymentId;
    }

    it.each([
      ['gateway', false, 175_000],
      ['cash', false, 175_000],
      ['failed', true, 165_000],
      ['voucher', false, 160_000],
    ] as const)('runs the real inspection-to-listing flow (%s)', async (method, failed, total) => {
      const s = await scenario();
      const { phone } = await setPhone(s.seller);
      let voucherCode: string | undefined;
      if (method === 'voucher') {
        voucherCode = `RSL-${randomUUID()}`;
        await prisma.voucher.create({
          data: {
            code: voucherCode,
            discountType: 'PERCENT',
            value: 10,
            startsAt: new Date(Date.now() - 86_400_000),
            endsAt: new Date(Date.now() + 172_800_000),
          },
        });
      }
      const v = await arrive(s, voucherCode);
      await v.start();
      const input = await reportInput(v, failed);
      const result = await postWithKey(v.tech, v.inspection + '/report', input).expect(201);
      expect(result.body).toEqual({
        grade: failed ? 'FAILED' : 'GOOD',
        canPublish: !failed,
        listingFee: failed ? 0 : 10_000,
        total,
      });
      await call(v.tech, 'post', v.job + '/report')
        .send(await workPhotos(v))
        .expect(201);
      const paymentId = await pay(v, s.seller, method, total);
      expect(await getBooking(v.bookingId)).toMatchObject({
        status: 'COMPLETED',
        paymentStatus: 'PAID',
        total,
        platformFee: failed ? 15_000 : 25_000,
        discount: method === 'voucher' ? 15_000 : 0,
      });
      await deliver(v.bookingId, 'booking.status_changed');
      const inspection = await prisma.resaleInspection.findUniqueOrThrow({
        where: { bookingId: v.bookingId },
      });
      expect(inspection.issuedAt).toBeInstanceOf(Date);
      expect(inspection.expiresAt!.getTime() - inspection.submittedAt!.getTime()).toBe(
        30 * 86_400_000,
      );
      if (failed) {
        expect(await row(s)).toMatchObject({ status: 'BLOCKED' });
        expect((await publish(s).expect(409)).body).toMatchObject({
          code: 'RESALE_INVALID_TRANSITION',
        });
      } else {
        expect(await row(s)).toMatchObject({ status: 'READY' });
        expect((await publish(s).expect(200)).body).toMatchObject({ status: 'PUBLISHED' });
      }
      // §6.5: rà các dấu vết của cả luồng, gồm dữ liệu riêng từ phiếu và tài khoản.
      const ids = [v.bookingId, s.listing.id, inspection.id, paymentId];
      const audits = await prisma.auditLog.findMany({ where: { entityId: { in: ids } } });
      const events = await prisma.outboxEvent.findMany({ where: { aggregateId: { in: ids } } });
      expect(audits).toContainEqual(
        expect.objectContaining({
          action: 'resale.report_submitted',
          actorId: v.tech.id,
          metadata: { bookingId: v.bookingId, grade: failed ? 'FAILED' : 'GOOD' },
        }),
      );
      for (const value of [input.serial, note, phone!, PRIVATE_PHONE]) {
        expect(JSON.stringify([audits, events])).not.toContain(value);
      }
    });

    async function ready(s: Scenario, serial = PRIVATE_SERIAL, snapshotBrand?: string) {
      if (snapshotBrand) {
        await prisma.resaleListing.update({
          where: { id: s.listing.id },
          data: { brand: snapshotBrand },
        });
      }
      const id = await booked(s);
      const report = await submitted(id);
      await prisma.resaleInspection.update({
        where: { id: report.id },
        data: { serial },
      });
      await (
        await terminal(id, 'COMPLETED')
      )();
      return id;
    }

    // §6.1: phiếu bị khiếu nại thì treo tin; chỉ hoàn hết phí thì phiếu mất hiệu lực. Đi qua API khiếu nại thật.
    it('suspends publishing during a dispute and invalidates the report only on a full refund', async () => {
      const s = await scenario();
      await setPhone(s.seller);
      const v = await arrive(s);
      await v.start();
      await postWithKey(v.tech, v.inspection + '/report', await reportInput(v)).expect(201);
      await call(v.tech, 'post', v.job + '/report')
        .send(await workPhotos(v))
        .expect(201);
      await pay(v, s.seller, 'cash', 175_000);
      await deliver(v.bookingId, 'booking.status_changed');
      await publish(s).expect(200);

      const admin = await actor('ADMIN');
      const openDispute = async () => {
        const photoKey = `disputes/${s.seller.id}/${randomUUID()}.jpg`;
        objects.set(photoKey, await png());
        const created = await postWithKey(s.seller, '/disputes', {
          bookingId: v.bookingId,
          kind: 'SERVICE_QUALITY',
          description: 'Phiếu kiểm định ghi sai tình trạng máy',
          photoKeys: [photoKey],
        }).expect(201);
        const { id } = created.body as { id: string };
        await deliver(id, 'dispute.opened');
        await call(admin, 'post', `/admin/disputes/${id}/review`).expect(200);
        return id;
      };
      const seller = async () =>
        (await call(s.seller, 'get', `${LISTINGS}/${s.listing.id}`).expect(200))
          .body as ResaleListing;

      const first = await openDispute();
      const detail = await call(admin, 'get', `/admin/disputes/${first}`).expect(200);
      expect(detail.body).toMatchObject({ redoAllowed: false });
      expect((await seller()).inspection).toMatchObject({ underDispute: true });
      await hide(s).expect(200);
      expect((await publish(s).expect(409)).body).toMatchObject({ code: 'RESALE_SUSPENDED' });

      // Bác khiếu nại: gỡ treo, phiếu vẫn dùng được. Sự kiện mở giao lại muộn không treo lần nữa.
      await call(admin, 'post', `/admin/disputes/${first}/reject`)
        .send({ note: 'Phiếu đúng' })
        .expect(200);
      await deliver(first, 'dispute.resolved');
      await deliver(first, 'dispute.opened');
      await publish(s).expect(200);

      const refund = async (id: string, refundAmount: number) => {
        await postWithKey(admin, `/admin/disputes/${id}/resolve`, {
          outcome: 'REFUND',
          refundAmount,
          note: 'Hoàn phí kiểm định',
        }).expect(200);
        const { id: refundId } = await prisma.refund.findFirstOrThrow({ where: { disputeId: id } });
        // Hai module phát hai sự kiện riêng nên thứ tự không cố định; giao trùng cũng không được đổi kết quả.
        await deliver(refundId, 'refund.succeeded');
        await deliver(id, 'dispute.resolved');
        await deliver(refundId, 'refund.succeeded');
      };
      // Hoàn một phần: chỉ gỡ treo, phiếu vẫn đăng được.
      await refund(await openDispute(), 150_000);
      expect((await seller()).inspection).toMatchObject({ underDispute: false, grade: 'GOOD' });
      await hide(s).expect(200);
      await publish(s).expect(200);

      // Hoàn nốt 25.000đ: cộng dồn đủ 175.000đ đã trả thì phiếu mất hiệu lực.
      await refund(await openDispute(), 25_000);
      expect(await seller()).toMatchObject({
        status: 'HIDDEN',
        hiddenReason: 'EXPIRED',
        inspection: null,
        warrantyVerified: false,
      });
      expect(
        await prisma.resaleInspection.findUniqueOrThrow({ where: { bookingId: v.bookingId } }),
      ).toMatchObject({ disputeOpen: false, invalidatedAt: expect.any(Date) });
      expect((await publish(s).expect(409)).body).toMatchObject({ code: 'RESALE_REPORT_EXPIRED' });
      expect(
        await prisma.resaleListingHistory.count({
          where: { listingId: s.listing.id, reason: 'inspection_invalidated' },
        }),
      ).toBe(1);
    });

    // §6.1: hoàn phí được xử lý trước khi sự kiện hoàn tất tới nơi thì phiếu sai không được phát hành.
    it('does not issue a report that was already invalidated', async () => {
      const s = await scenario();
      const id = await booked(s);
      const report = await submitted(id);
      const complete = await terminal(id, 'COMPLETED');
      await worker.get(EventEmitter2).emitAsync('refund.succeeded', {
        refundId: randomUUID(),
        paymentId: randomUUID(),
        bookingId: id,
        destination: 'VOUCHER',
        amount: 175_000,
        voucherCode: null,
        succeededAt: new Date().toISOString(),
        customerId: s.seller.id,
        disputeId: null,
        fullyRefunded: true,
      });
      await complete();
      expect(await row(s)).toMatchObject({ status: 'DRAFT', currentInspectionId: null });
      expect(
        await prisma.resaleInspection.findUniqueOrThrow({ where: { id: report.id } }),
      ).toMatchObject({ issuedAt: null });
    });

    // §5, §6.2: tin đang hiện mà phiếu hết hạn không được giữ chỗ serial của tin mới.
    it('releases the serial of an expired published listing', async () => {
      const old = await scenario();
      const fresh = await scenario();
      const serial = randomUUID();
      const oldBooking = await ready(old, serial);
      await ready(fresh, serial);
      await Promise.all([setPhone(old.seller), setPhone(fresh.seller)]);
      await publish(old).expect(200);
      expect((await publish(fresh).expect(409)).body).toMatchObject({
        code: 'RESALE_SERIAL_IN_USE',
      });
      await prisma.resaleInspection.update({
        where: { bookingId: oldBooking },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await publish(fresh).expect(200);
      expect(await row(old)).toMatchObject({ status: 'HIDDEN', hiddenReason: 'EXPIRED' });
    });

    it('checks ownership, status, expiration and phone before publishing', async () => {
      const s = await scenario();
      const other = await actor('CUSTOMER');
      await publish(s, other).expect(404);
      await hide(s, other).expect(404);
      expect((await publish(s).expect(409)).body).toMatchObject({
        code: 'RESALE_INVALID_TRANSITION',
      });
      const id = await booked(s);
      expect((await publish(s).expect(409)).body).toMatchObject({
        code: 'RESALE_INVALID_TRANSITION',
      });
      await submitted(id);
      await (
        await terminal(id, 'COMPLETED')
      )();
      expect((await publish(s).expect(409)).body).toMatchObject({
        code: 'RESALE_PHONE_REQUIRED',
      });
      await prisma.resaleInspection.update({
        where: { bookingId: id },
        data: { expiresAt: new Date(0) },
      });
      expect((await publish(s).expect(409)).body).toMatchObject({ code: 'RESALE_REPORT_EXPIRED' });
    });

    it('allows one normalized serial winner, then hides and republishes without a fee', async () => {
      const a = await scenario();
      const b = await scenario();
      const serial = randomUUID();
      const idA = await ready(a, serial);
      // §6.2: mô phỏng snapshot cũ chứa khoảng trắng, dù DTO hiện tại đã trim hãng.
      const idB = await ready(b, serial.toLowerCase(), 'lg ');
      await Promise.all([setPhone(a.seller), setPhone(b.seller)]);
      const responses = await Promise.all([publish(a), publish(b)]);
      expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(responses.find(({ status }) => status === 409)?.body).toMatchObject({
        code: 'RESALE_SERIAL_IN_USE',
      });
      const [winner, id] = responses[0].status === 200 ? [a, idA] : [b, idB];
      const { total } = await getBooking(id);
      expect((await hide(winner).expect(200)).body).toMatchObject({
        status: 'HIDDEN',
        hiddenReason: 'SOLD',
      });
      expect((await publish(winner).expect(200)).body).toMatchObject({
        status: 'PUBLISHED',
        hiddenReason: null,
        publishedAt: expect.any(String),
      });
      expect((await getBooking(id)).total).toBe(total);
    });
  });
});
