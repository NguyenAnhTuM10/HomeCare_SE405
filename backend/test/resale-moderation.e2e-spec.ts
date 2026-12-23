/**
 * Layer e2e: báo cáo tin và quản trị sàn đồ cũ (docs/specs/resale.md §5, §6.5–§6.8, §7, AC19, AC20).
 * Test viết theo spec và hợp đồng packages/shared, không dựa vào thân hàm service. Tin PUBLISHED dựng thẳng
 * bằng Prisma, mỗi ca tự tạo người và tin riêng; outbox giao bằng tay qua WorkerModule.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import {
  adminResaleListingDetailSchema,
  adminResaleListingPageSchema,
  adminResaleReportDetailSchema,
  adminResaleReportPageSchema,
  resaleMessageSchema,
  resaleTechnicianStatsSchema,
  resaleThreadSchema,
  type AdminResaleListing,
  type ResaleListingStatus,
  type UserRole,
} from '@homecare/shared';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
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
import { WorkerModule } from '../src/worker.module';

const API = '/api/v1';
const PRICE = 1_000_000;
const REASON = 'Ảnh và phiếu không khớp nhau';
const DESCRIPTION = 'Máy thực tế khác hẳn phiếu kiểm định';
const DAY = 86_400_000;

interface Actor {
  id: string;
  name: string;
  token: string;
}

interface ListingOptions {
  status?: ResaleListingStatus;
  technicianId?: string;
  grade?: 'GOOD' | 'FAIR' | 'FAILED';
  createdAt?: Date;
}

describe('Resale moderation (e2e)', () => {
  let app: NestExpressApplication;
  let worker: TestingModule;
  let http: Server;
  let prisma: PrismaService;
  let checklistTemplateId: string;
  // Kho ảnh giả: nội dung trả về chính là khóa, để biết route media đã đọc đúng ảnh nào.
  const objects = new Set<string>();

  beforeAll(async () => {
    const storage = {
      head: async (key: string) =>
        objects.has(key) ? { size: 10, contentType: 'image/jpeg' } : null,
      read: async (key: string) => Buffer.from(key),
      putOnce: async (key: string) => {
        objects.add(key);
      },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue(storage)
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

  afterAll(async () => {
    await worker?.close();
    await app?.close();
  });

  // ---------------------------------------------------------------------------------- fixture

  async function actor(role: UserRole = 'CUSTOMER'): Promise<Actor> {
    const name = `Người kiểm duyệt ${randomUUID()}`;
    const user = await prisma.user.create({
      data: {
        email: `mod-${randomUUID()}@example.com`,
        fullName: name,
        passwordHash: 'not-used',
        role,
        phone: `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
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

  const photoKey = (userId: string) => {
    const key = `resale/listings/${userId}/${randomUUID()}.jpg`;
    objects.add(key);
    return key;
  };
  const photoIdOf = (key: string) => key.slice(key.lastIndexOf('/') + 1, -'.jpg'.length);

  const snapshot = (photoKeys: string[]) => ({
    category: 'WASHER',
    brand: 'LG',
    model: 'WM-MOD',
    purchaseYear: null,
    warrantyUntil: null,
    hasInvoice: false,
    photoKeys,
  });

  // Phiếu đã phát hành còn hạn (§5); `district` riêng cho từng tin để lọc trang đồ cũ không lẫn tin khác.
  async function listing(seller: Actor, options: ListingOptions = {}) {
    const status = options.status ?? 'PUBLISHED';
    const district = `Quận ${randomUUID()}`;
    const row = await prisma.resaleListing.create({
      data: {
        sellerId: seller.id,
        category: 'WASHER',
        brand: 'LG',
        model: 'WM-MOD',
        hasInvoice: false,
        photoKeys: [photoKey(seller.id)],
        askingPrice: PRICE,
        publishedAt: new Date(),
        status,
        ...(status === 'HIDDEN' ? { hiddenReason: 'PAUSED' as const } : {}),
        ward: 'Phường 1',
        district,
        city: 'TP.HCM',
        serialKey: `lg:${randomUUID()}`,
        ...(options.createdAt ? { createdAt: options.createdAt } : {}),
      },
    });
    const bookingId = randomUUID();
    const labelPhotoKey = `resale/inspections/${bookingId}/${randomUUID()}.jpg`;
    const inspection = await prisma.resaleInspection.create({
      data: {
        listingId: row.id,
        bookingId,
        technicianId: options.technicianId,
        itemSnapshot: snapshot(row.photoKeys),
        addressSnapshot: { ward: 'Phường 1', district, city: 'TP.HCM' },
        checklistTemplateId,
        results: [],
        serial: randomUUID(),
        labelPhotoKey,
        grade: options.grade ?? 'GOOD',
        submittedAt: new Date(),
        issuedAt: new Date(),
        expiresAt: new Date(Date.now() + 20 * DAY),
      },
    });
    await prisma.resaleListing.update({
      where: { id: row.id },
      data: { currentInspectionId: inspection.id },
    });
    return { id: row.id, bookingId, inspectionId: inspection.id, district, labelPhotoKey };
  }

  async function scenario() {
    const [seller, buyer] = await Promise.all([actor(), actor()]);
    return { seller, buyer, item: await listing(seller) };
  }

  // ---------------------------------------------------------------------------------- HTTP

  const call = (who: Actor, method: 'get' | 'post' | 'patch', path: string) =>
    request(http)
      [method](API + path)
      .set('Authorization', `Bearer ${who.token}`);

  const reportRaw = (who: Actor, listingId: string, body: object = {}) =>
    call(who, 'post', `/resale/listings/${listingId}/reports`).send({
      reason: 'FRAUD',
      description: DESCRIPTION,
      ...body,
    });
  async function report(who: Actor, listingId: string, body: object = {}) {
    const response = await reportRaw(who, listingId, body).expect(201);
    expect(response.body).toEqual({ id: expect.any(String) });
    return (response.body as { id: string }).id;
  }

  const suspendRaw = (admin: Actor, listingId: string, body: object = { reason: REASON }) =>
    call(admin, 'post', `/admin/resale/listings/${listingId}/suspend`).send(body);
  const restoreRaw = (admin: Actor, listingId: string, body: object = { reason: REASON }) =>
    call(admin, 'post', `/admin/resale/listings/${listingId}/restore`).send(body);
  const resolveRaw = (admin: Actor, reportId: string, body: object) =>
    call(admin, 'post', `/admin/resale/reports/${reportId}/resolve`).send({
      reason: REASON,
      ...body,
    });
  const blockRaw = (admin: Actor, userId: string, body: object = { reason: REASON }) =>
    call(admin, 'post', `/admin/resale/users/${userId}/block`).send(body);
  const unblockRaw = (admin: Actor, userId: string, body: object = { reason: REASON }) =>
    call(admin, 'post', `/admin/resale/users/${userId}/unblock`).send(body);

  const openRaw = (who: Actor, listingId: string) =>
    call(who, 'post', `/resale/listings/${listingId}/thread`);
  async function open(who: Actor, listingId: string) {
    return resaleThreadSchema.parse((await openRaw(who, listingId).expect(200)).body);
  }
  const sendRaw = (who: Actor, threadId: string, body = 'Máy còn không bạn?') =>
    call(who, 'post', `/resale/threads/${threadId}/messages`).send({
      clientMessageId: randomUUID(),
      body,
    });
  const offerRaw = (who: Actor, listingId: string, amount = 700_000) =>
    call(who, 'post', `/resale/listings/${listingId}/offers`)
      .set('Idempotency-Key', randomUUID())
      .send({ amount });
  async function offer(who: Actor, listingId: string, amount = 700_000) {
    const response = await offerRaw(who, listingId, amount).expect(201);
    const card = resaleMessageSchema.parse(response.body);
    if (!card.offer) throw new Error('Thẻ trả giá thiếu đề nghị');
    return { threadId: card.threadId, offerId: card.offer.id };
  }
  const publishRaw = (seller: Actor, listingId: string) =>
    call(seller, 'post', `/resale/my/listings/${listingId}/publish`).send({ askingPrice: PRICE });
  const hideRaw = (seller: Actor, listingId: string) =>
    call(seller, 'post', `/resale/my/listings/${listingId}/hide`).send({ reason: 'PAUSED' });

  const row = (id: string) => prisma.resaleListing.findUniqueOrThrow({ where: { id } });
  const reportRow = (id: string) => prisma.resaleReport.findUniqueOrThrow({ where: { id } });
  const offerRow = (id: string) => prisma.resaleOffer.findUniqueOrThrow({ where: { id } });
  const inspectionRow = (id: string) =>
    prisma.resaleInspection.findUniqueOrThrow({ where: { id } });
  const audits = (admin: Actor) => prisma.auditLog.findMany({ where: { actorId: admin.id } });
  const liveOffers = (where: { buyerId?: string; listingId?: string }) =>
    prisma.resaleOffer.count({ where: { ...where, status: { in: ['PENDING', 'ACCEPTED'] } } });

  // Mọi đường đọc của người mua phải cùng nói một điều: tin đang hiện, hoặc không tồn tại.
  async function expectOnMarket(
    buyer: Actor,
    item: { id: string; district: string },
    visible: boolean,
  ) {
    const list = await call(
      buyer,
      'get',
      `/resale/listings?district=${encodeURIComponent(item.district)}`,
    ).expect(200);
    expect((list.body as { items: { id: string }[] }).items.map(({ id }) => id)).toEqual(
      visible ? [item.id] : [],
    );
    const status = visible ? 200 : 404;
    await call(buyer, 'get', `/resale/listings/${item.id}`).expect(status);
    const [key] = (await row(item.id)).photoKeys;
    await call(buyer, 'get', `/resale/media/listing/${item.id}/${photoIdOf(key)}`).expect(status);
    await call(buyer, 'post', `/resale/listings/${item.id}/phone`).expect(status);
  }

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

  // Đi hết các trang của một bảng admin; con trỏ đứng yên thì dừng ở chặn trên và test hỏng.
  async function walk<T>(
    admin: Actor,
    path: string,
    schema: { parse: (body: unknown) => { items: T[]; nextCursor: string | null } },
    limit = 50,
  ) {
    const items: T[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const separator: string = path.includes('?') ? '&' : '?';
      const response: request.Response = await call(
        admin,
        'get',
        `${path}${separator}limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      ).expect(200);
      const page = schema.parse(response.body);
      expect(page.items.length).toBeLessThanOrEqual(limit);
      items.push(...page.items);
      cursor = page.nextCursor;
      pages++;
    } while (cursor && pages < 2000);
    expect(cursor).toBeNull();
    return items;
  }

  // ---------------------------------------------------------------------------------- M5.1

  describe('reports', () => {
    // AC19: mỗi người một lần cho mỗi tin.
    it('accepts one report per person and answers 409 to the second', async () => {
      const { buyer, item } = await scenario();
      const id = await report(buyer, item.id);
      const again = await reportRaw(buyer, item.id, { reason: 'DUPLICATE' }).expect(409);
      expect(again.body).toMatchObject({ code: 'CONFLICT' });
      expect(await prisma.resaleReport.findMany({ where: { listingId: item.id } })).toEqual([
        expect.objectContaining({
          id,
          reporterId: buyer.id,
          inspectionId: item.inspectionId,
          reason: 'FRAUD',
          description: DESCRIPTION,
          status: 'OPEN',
        }),
      ]);
    });

    it('creates one row when the same person reports twice in parallel', async () => {
      for (let round = 0; round < 5; round++) {
        const { buyer, item } = await scenario();
        const results = await Promise.all([reportRaw(buyer, item.id), reportRaw(buyer, item.id)]);
        expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
        expect(results.find(({ status }) => status === 409)?.body).toMatchObject({
          code: 'CONFLICT',
        });
        expect(await prisma.resaleReport.count({ where: { listingId: item.id } })).toBe(1);
      }
    });

    it('requires a photo of the reporter for NOT_AS_REPORTED and rejects bad bodies', async () => {
      const { seller, buyer, item } = await scenario();
      for (const body of [
        { reason: 'NOT_AS_REPORTED' },
        { reason: 'NOT_AS_REPORTED', photoKeys: [] },
        { description: 'ngắn' },
        { status: 'ACTIONED' },
      ]) {
        expect((await reportRaw(buyer, item.id, body).expect(400)).body).toMatchObject({
          code: 'VALIDATION_FAILED',
        });
      }
      // §6.5: không nhận ảnh của người khác, cũng không nhận khóa chưa tải lên.
      for (const key of [photoKey(seller.id), `resale/listings/${buyer.id}/${randomUUID()}.jpg`]) {
        const refused = await reportRaw(buyer, item.id, {
          reason: 'NOT_AS_REPORTED',
          photoKeys: [key],
        }).expect(400);
        expect(['RESALE_PHOTO_INVALID', 'VALIDATION_FAILED']).toContain(
          (refused.body as { code: string }).code,
        );
      }
      expect(await prisma.resaleReport.count({ where: { listingId: item.id } })).toBe(0);

      const key = photoKey(buyer.id);
      const id = await report(buyer, item.id, { reason: 'NOT_AS_REPORTED', photoKeys: [key] });
      expect((await reportRow(id)).photoKeys).toEqual([key]);
    });

    it('refuses the own listing and unknown listings', async () => {
      const { seller, buyer, item } = await scenario();
      expect((await reportRaw(seller, item.id).expect(409)).body).toMatchObject({
        code: 'RESALE_OWN_LISTING',
      });
      expect((await reportRaw(buyer, randomUUID()).expect(404)).body).toMatchObject({
        code: 'NOT_FOUND',
      });
      expect(await prisma.resaleReport.count({ where: { listingId: item.id } })).toBe(0);
    });

    // Tin đã ẩn: người lạ không biết nó tồn tại; người từng trò chuyện vẫn báo được.
    it('lets only people who had a thread report a hidden listing', async () => {
      const { seller, buyer, item } = await scenario();
      const thread = await open(buyer, item.id);
      await sendRaw(buyer, thread.id).expect(200);
      await hideRaw(seller, item.id).expect(200);

      const stranger = await reportRaw(await actor(), item.id).expect(404);
      expect(stranger.body).toMatchObject({ code: 'NOT_FOUND' });
      const id = await report(buyer, item.id);
      expect(await reportRow(id)).toMatchObject({ reporterId: buyer.id, listingId: item.id });
      expect(await prisma.resaleReport.count({ where: { listingId: item.id } })).toBe(1);
    });

    // AC19: báo cáo không tự treo tin.
    it('keeps the listing on the market after ten reports', async () => {
      const { buyer, item } = await scenario();
      for (let i = 0; i < 10; i++) await report(await actor(), item.id);
      expect(await row(item.id)).toMatchObject({
        status: 'PUBLISHED',
        suspended: false,
        hiddenReason: null,
      });
      await expectOnMarket(buyer, item, true);
    });

    it('pins each report to the inspection that was current when it was made', async () => {
      const { buyer, item } = await scenario();
      const first = await report(buyer, item.id);
      const newer = await prisma.resaleInspection.create({
        data: {
          listingId: item.id,
          bookingId: randomUUID(),
          itemSnapshot: snapshot((await row(item.id)).photoKeys),
          addressSnapshot: { ward: 'Phường 1', district: item.district, city: 'TP.HCM' },
          checklistTemplateId,
          results: [],
          serial: randomUUID(),
          grade: 'GOOD',
          submittedAt: new Date(),
          issuedAt: new Date(),
          expiresAt: new Date(Date.now() + 30 * DAY),
        },
      });
      await prisma.resaleListing.update({
        where: { id: item.id },
        data: { currentInspectionId: newer.id },
      });
      const second = await report(await actor(), item.id);
      expect((await reportRow(first)).inspectionId).toBe(item.inspectionId);
      expect((await reportRow(second)).inspectionId).toBe(newer.id);
    });
  });

  // ---------------------------------------------------------------------------------- M5.2

  describe('suspension', () => {
    // AC20, §5: treo là cờ riêng, không đổi `status`; §6.8: chat chỉ đọc; §6.9: đề nghị đóng theo.
    it.each(['PENDING', 'ACCEPTED'] as const)(
      'hides the listing, closes a %s offer, freezes chat and restores everything',
      async (from) => {
        const admin = await actor('ADMIN');
        const { seller, buyer, item } = await scenario();
        const card = await offer(buyer, item.id);
        if (from === 'ACCEPTED')
          await call(seller, 'post', `/resale/offers/${card.offerId}/accept`).expect(200);
        await expectOnMarket(buyer, item, true);

        const response = await suspendRaw(admin, item.id).expect(200);
        expect(adminResaleListingDetailSchema.parse(response.body)).toMatchObject({
          id: item.id,
          status: 'PUBLISHED',
          suspended: true,
          suspendReason: REASON,
        });
        expect(await row(item.id)).toMatchObject({
          status: 'PUBLISHED',
          suspended: true,
          suspendReason: REASON,
        });
        await expectOnMarket(buyer, item, false);
        // §5: người bán biết tin bị treo, nhưng không thấy lý do nội bộ của admin.
        const mine = await call(seller, 'get', `/resale/my/listings/${item.id}`).expect(200);
        expect(mine.body).toMatchObject({ status: 'PUBLISHED', suspended: true });
        expect(JSON.stringify(mine.body)).not.toContain(REASON);
        expect((await offerRow(card.offerId)).status).toBe('CLOSED');
        for (const who of [buyer, seller]) {
          expect((await sendRaw(who, card.threadId).expect(409)).body).toMatchObject({
            code: 'CHAT_READ_ONLY',
          });
          await call(who, 'get', `/resale/threads/${card.threadId}/messages`).expect(200);
        }
        await openRaw(await actor(), item.id).expect(404);

        expect((await suspendRaw(admin, item.id).expect(409)).body).toMatchObject({
          code: 'RESALE_INVALID_TRANSITION',
        });

        await restoreRaw(admin, item.id).expect(200);
        expect(await row(item.id)).toMatchObject({ status: 'PUBLISHED', suspended: false });
        expect((await inspectionRow(item.inspectionId)).invalidatedAt).toBeNull();
        await expectOnMarket(buyer, item, true);
        await sendRaw(buyer, card.threadId).expect(200);
        // Đề nghị đã đóng thì không sống lại.
        expect((await offerRow(card.offerId)).status).toBe('CLOSED');
        expect((await restoreRaw(admin, item.id).expect(409)).body).toMatchObject({
          code: 'RESALE_INVALID_TRANSITION',
        });
      },
    );

    it('does not let the seller republish a suspended listing', async () => {
      const admin = await actor('ADMIN');
      const { seller, buyer, item } = await scenario();
      await suspendRaw(admin, item.id).expect(200);
      await hideRaw(seller, item.id).expect(200);
      expect((await publishRaw(seller, item.id).expect(409)).body).toMatchObject({
        code: 'RESALE_SUSPENDED',
      });
      expect(await row(item.id)).toMatchObject({ status: 'HIDDEN', suspended: true });
      await expectOnMarket(buyer, item, false);
    });

    it('does not bring back a listing whose report expired while suspended', async () => {
      const admin = await actor('ADMIN');
      const { buyer, item } = await scenario();
      await suspendRaw(admin, item.id).expect(200);
      await prisma.resaleInspection.update({
        where: { id: item.inspectionId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await restoreRaw(admin, item.id).expect(200);
      expect((await row(item.id)).suspended).toBe(false);
      await expectOnMarket(buyer, item, false);
    });

    // §10: người bán được báo một lần dù sự kiện giao lặp.
    it('notifies the seller once about the suspension', async () => {
      const admin = await actor('ADMIN');
      const { seller, item } = await scenario();
      await suspendRaw(admin, item.id).expect(200);
      await deliver('resale.listing_suspended', [item.id], 2);
      expect(await prisma.notification.findMany({ where: { userId: seller.id } })).toEqual([
        expect.objectContaining({
          type: 'resale.listing_suspended',
          data: expect.objectContaining({ listingId: item.id }),
        }),
      ]);
    });
  });

  // ---------------------------------------------------------------------------------- M5.3

  // §6.7: khóa đua với lệnh của người bị khóa, thứ tự nào cũng không được lọt tin hay đề nghị.
  describe('block races', () => {
    it('never leaves a published listing when blocking races publish', async () => {
      const admin = await actor('ADMIN');
      for (let round = 0; round < 5; round++) {
        const seller = await actor();
        const item = await listing(seller, { status: 'HIDDEN' });
        const [blocked, published] = await Promise.all([
          blockRaw(admin, seller.id),
          publishRaw(seller, item.id),
        ]);
        expect(blocked.status).toBe(204);
        expect([200, 403]).toContain(published.status);
        if (published.status === 403)
          expect(published.body).toMatchObject({ code: 'RESALE_BLOCKED_USER' });
        expect(
          await prisma.resaleListing.count({ where: { sellerId: seller.id, status: 'PUBLISHED' } }),
        ).toBe(0);
      }
    });

    it('never leaves a live offer when blocking races an offer of that buyer', async () => {
      const admin = await actor('ADMIN');
      for (let round = 0; round < 5; round++) {
        const { buyer, item } = await scenario();
        const [blocked, offered] = await Promise.all([
          blockRaw(admin, buyer.id),
          offerRaw(buyer, item.id),
        ]);
        expect(blocked.status).toBe(204);
        expect([201, 403]).toContain(offered.status);
        if (offered.status === 403)
          expect(offered.body).toMatchObject({ code: 'RESALE_BLOCKED_USER' });
        expect(await liveOffers({ buyerId: buyer.id })).toBe(0);
      }
    });

    it('never leaves a live offer when blocking the seller races an incoming offer', async () => {
      const admin = await actor('ADMIN');
      for (let round = 0; round < 5; round++) {
        const { seller, buyer, item } = await scenario();
        const [blocked, offered] = await Promise.all([
          blockRaw(admin, seller.id),
          offerRaw(buyer, item.id),
        ]);
        expect(blocked.status).toBe(204);
        expect([201, 404, 409]).toContain(offered.status);
        expect(await liveOffers({ listingId: item.id })).toBe(0);
        expect((await row(item.id)).status).toBe('HIDDEN');
      }
    });
  });

  // ---------------------------------------------------------------------------------- M5.4

  describe('blocked users', () => {
    // §6.6: khóa mục đồ cũ chặn mọi thao tác ghi, giữ nguyên quyền đọc.
    it('gets 403 on every write route and 200 on reads', async () => {
      const admin = await actor('ADMIN');
      const blocked = await actor();
      const other = await actor();
      const own = await listing(blocked);
      const hidden = await listing(blocked, { status: 'HIDDEN' });
      const draft = await listing(blocked, { status: 'DRAFT' });
      await prisma.resaleListing.update({
        where: { id: draft.id },
        data: { currentInspectionId: null },
      });
      const theirs = await listing(other);
      const incoming = await offer(other, own.id);
      const asBuyer = await open(blocked, theirs.id);
      await sendRaw(blocked, asBuyer.id).expect(200);
      const reply = await sendRaw(other, asBuyer.id, 'Còn nhé').expect(200);
      const address = await prisma.address.create({
        data: {
          userId: blocked.id,
          label: 'Nhà',
          line1: '1 Đường kiểm thử',
          ward: 'Phường 1',
          district: 'Quận 1',
          city: 'TP.HCM',
          lat: 10.78,
          lng: 106.7,
        },
      });
      const listingCount = await prisma.resaleListing.count({ where: { sellerId: blocked.id } });

      await blockRaw(admin, blocked.id).expect(204);
      expect(await prisma.resaleUserBlock.findMany({ where: { userId: blocked.id } })).toEqual([
        expect.objectContaining({ reason: REASON, blockedBy: admin.id, liftedAt: null }),
      ]);
      expect(await row(own.id)).toMatchObject({ status: 'HIDDEN', hiddenReason: 'BLOCKED' });
      expect((await offerRow(incoming.offerId)).status).toBe('CLOSED');
      await expectOnMarket(other, own, false);

      const attempts: Record<string, () => request.Test> = {
        create: () =>
          call(blocked, 'post', '/resale/my/listings').send({
            category: 'WASHER',
            brand: 'LG',
            model: 'WM-2',
            hasInvoice: false,
            photoKeys: [photoKey(blocked.id)],
          }),
        inspection: () =>
          call(blocked, 'post', `/resale/my/listings/${draft.id}/inspections`)
            .set('Idempotency-Key', randomUUID())
            .send({
              addressId: address.id,
              scheduledStart: new Date(Date.now() + DAY).toISOString(),
            }),
        publish: () => publishRaw(blocked, hidden.id),
        phone: () => call(blocked, 'post', `/resale/listings/${theirs.id}/phone`),
        openChat: () => openRaw(blocked, theirs.id),
        message: () => sendRaw(blocked, asBuyer.id),
        offer: () => offerRaw(blocked, theirs.id),
        accept: () => call(blocked, 'post', `/resale/offers/${incoming.offerId}/accept`),
        decline: () => call(blocked, 'post', `/resale/offers/${incoming.offerId}/decline`),
        report: () => reportRaw(blocked, theirs.id),
        // Chặn trước khi xử lý ảnh, để người bị khóa không ghi được gì vào kho.
        uploadPhoto: () =>
          call(blocked, 'post', '/resale/photos').attach('photo', Buffer.from('x'), 'may.jpg'),
      };
      // Chạy lần lượt và so theo tên để thấy ngay route nào còn lọt.
      const results: Record<string, unknown> = {};
      for (const [name, attempt] of Object.entries(attempts)) {
        const response = await attempt();
        results[name] = [response.status, (response.body as { code?: string }).code];
      }
      expect(results).toEqual(
        Object.fromEntries(
          Object.keys(attempts).map((name) => [name, [403, 'RESALE_BLOCKED_USER']]),
        ),
      );
      expect(await prisma.resaleListing.count({ where: { sellerId: blocked.id } })).toBe(
        listingCount,
      );
      expect(await prisma.booking.count({ where: { customerId: blocked.id } })).toBe(0);
      expect(await prisma.resaleReport.count({ where: { reporterId: blocked.id } })).toBe(0);
      expect(await liveOffers({ buyerId: blocked.id })).toBe(0);

      for (const path of [
        '/resale/listings',
        `/resale/listings/${theirs.id}`,
        '/resale/my/listings',
        `/resale/my/listings/${own.id}`,
        '/resale/threads',
        `/resale/threads/${asBuyer.id}/messages`,
      ])
        await call(blocked, 'get', path).expect(200);
      await call(blocked, 'post', `/resale/threads/${asBuyer.id}/read`)
        .send({ upToMessageId: (reply.body as { id: string }).id })
        .expect(200);

      // Người kia trong cuộc trò chuyện cũng chỉ còn xem lại (§6.8).
      for (const threadId of [asBuyer.id, incoming.threadId]) {
        expect((await sendRaw(other, threadId).expect(409)).body).toMatchObject({
          code: 'CHAT_READ_ONLY',
        });
        await call(other, 'get', `/resale/threads/${threadId}/messages`).expect(200);
        // App dựa vào `mode` để bỏ ô nhập, nên cả hai bên phải đọc được chế độ chỉ xem.
        for (const who of [other, blocked])
          expect(
            (await call(who, 'get', `/resale/threads/${threadId}`).expect(200)).body,
          ).toMatchObject({ mode: 'READ_ONLY' });
      }

      await unblockRaw(admin, blocked.id).expect(204);
      expect(
        await prisma.resaleUserBlock.count({ where: { userId: blocked.id, liftedAt: null } }),
      ).toBe(0);
      // Tin của người kia vẫn đang hiện, nên mở khóa xong là nhắn tiếp được.
      expect(
        (await call(other, 'get', `/resale/threads/${asBuyer.id}`).expect(200)).body,
      ).toMatchObject({ mode: 'OPEN', listing: { available: true } });
      // Mở khóa không tự đăng lại; người bán tự bấm thì được.
      expect((await row(own.id)).status).toBe('HIDDEN');
      await expectOnMarket(other, own, false);
      await publishRaw(blocked, own.id).expect(200);
      await expectOnMarket(other, own, true);
    });

    it('answers 404 when blocking an unknown user', async () => {
      const admin = await actor('ADMIN');
      const unknown = randomUUID();
      expect((await blockRaw(admin, unknown).expect(404)).body).toMatchObject({
        code: 'NOT_FOUND',
      });
      expect(await prisma.resaleUserBlock.count({ where: { userId: unknown } })).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------------- M5.5

  describe('admin access, audit and reasons', () => {
    it('rejects customers, technicians and anonymous callers on every admin route', async () => {
      const { seller, buyer, item } = await scenario();
      const id = await report(buyer, item.id);
      const routes: ['get' | 'post', string, object?][] = [
        ['get', '/admin/resale/listings'],
        ['get', `/admin/resale/listings/${item.id}`],
        ['post', `/admin/resale/listings/${item.id}/suspend`, { reason: REASON }],
        ['post', `/admin/resale/listings/${item.id}/restore`, { reason: REASON }],
        ['get', '/admin/resale/reports'],
        ['get', `/admin/resale/reports/${id}`],
        ['post', `/admin/resale/reports/${id}/resolve`, { outcome: 'SUSPEND', reason: REASON }],
        ['post', `/admin/resale/users/${seller.id}/block`, { reason: REASON }],
        ['post', `/admin/resale/users/${seller.id}/unblock`, { reason: REASON }],
        ['get', '/admin/resale/technician-stats'],
      ];
      const tech = await actor('TECHNICIAN');
      for (const [method, path, body] of routes) {
        for (const who of [seller, buyer, tech])
          await call(who, method, path).send(body).expect(403);
        await request(http)
          [method](API + path)
          .send(body)
          .expect(401);
      }
      expect(await row(item.id)).toMatchObject({ status: 'PUBLISHED', suspended: false });
      expect((await reportRow(id)).status).toBe('OPEN');
      expect(await prisma.resaleUserBlock.count({ where: { userId: seller.id } })).toBe(0);
    });

    it('rejects a missing or too short reason without changing anything', async () => {
      const admin = await actor('ADMIN');
      const { seller, buyer, item } = await scenario();
      const id = await report(buyer, item.id);
      for (const body of [{}, { reason: 'abcd' }, { reason: '  abc   ' }]) {
        const responses = [
          await suspendRaw(admin, item.id, body),
          await restoreRaw(admin, item.id, body),
          await call(admin, 'post', `/admin/resale/reports/${id}/resolve`).send({
            outcome: 'SUSPEND',
            ...body,
          }),
          await blockRaw(admin, seller.id, body),
          await unblockRaw(admin, seller.id, body),
        ];
        expect(responses.map(({ status }) => status)).toEqual([400, 400, 400, 400, 400]);
        for (const response of responses)
          expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
      }
      expect((await row(item.id)).suspended).toBe(false);
      expect((await reportRow(id)).status).toBe('OPEN');
      expect(await prisma.resaleUserBlock.count({ where: { userId: seller.id } })).toBe(0);
      expect(await audits(admin)).toEqual([]);
    });

    // M5.5: mỗi thao tác đúng một dòng audit mang tên admin và lý do.
    it('writes exactly one audit row with the reason for each admin action', async () => {
      const { seller, buyer, item } = await scenario();
      const other = await scenario();
      const dismissed = await report(buyer, item.id);
      const actioned = await report(other.buyer, other.item.id);
      const actions: [string, number, (admin: Actor) => request.Test][] = [
        ['suspend', 200, (admin) => suspendRaw(admin, item.id)],
        ['restore', 200, (admin) => restoreRaw(admin, item.id)],
        ['dismiss', 200, (admin) => resolveRaw(admin, dismissed, { outcome: 'DISMISS' })],
        ['resolve-suspend', 200, (admin) => resolveRaw(admin, actioned, { outcome: 'SUSPEND' })],
        ['block', 204, (admin) => blockRaw(admin, seller.id)],
        ['unblock', 204, (admin) => unblockRaw(admin, seller.id)],
      ];
      for (const [name, status, run] of actions) {
        const admin = await actor('ADMIN');
        await run(admin).expect(status);
        const rows = await audits(admin);
        expect([name, rows.length]).toEqual([name, 1]);
        expect(rows[0].actorRole).toBe('ADMIN');
        expect(JSON.stringify(rows[0].metadata)).toContain(REASON);
      }
    });
  });

  // §6.5, AC14: admin chép số hay serial vào lý do thì audit chỉ giữ bản đã che, bảng nghiệp vụ giữ đủ.
  describe('private data in admin reasons (§6.5)', () => {
    const SERIAL = 'SNMOD-XQ7KB';
    const PHONES = ['0912345678', '0987 654 321', '0987654321'];
    const reasonWith = (serial: string) =>
      `Gọi 0912345678 hoặc 0987 654 321 về máy ${serial}, đã đối chiếu`;
    const MASKED = 'Gọi ••••• hoặc ••••• về máy •••••, đã đối chiếu';
    const FULL = reasonWith(SERIAL);

    async function withSerial() {
      const s = await scenario();
      await prisma.resaleInspection.update({
        where: { id: s.item.inspectionId },
        data: { serial: SERIAL },
      });
      return s;
    }
    async function expectMaskedAudit(admin: Actor, masked: string, secrets: string[]) {
      const rows = await audits(admin);
      expect(rows).toHaveLength(1);
      expect(rows[0].metadata).toMatchObject({ reason: masked });
      for (const secret of secrets) expect(JSON.stringify(rows)).not.toContain(secret);
    }
    const historyReasons = async (admin: Actor) =>
      (await prisma.resaleListingHistory.findMany({ where: { actorId: admin.id } })).map(
        ({ reason }) => reason,
      );

    it.each([false, true])(
      '§6.5 treo và bỏ treo tin (invalidateReport=%s): audit che, lịch sử và tin giữ đủ',
      async (invalidateReport) => {
        const { item } = await withSerial();
        const suspender = await actor('ADMIN');
        await suspendRaw(suspender, item.id, { reason: FULL }).expect(200);
        await expectMaskedAudit(suspender, MASKED, [...PHONES, SERIAL]);
        expect(await historyReasons(suspender)).toEqual([FULL]);
        expect((await row(item.id)).suspendReason).toBe(FULL);

        const restorer = await actor('ADMIN');
        await restoreRaw(restorer, item.id, { reason: FULL, invalidateReport }).expect(200);
        await expectMaskedAudit(restorer, MASKED, [...PHONES, SERIAL]);
        expect(await historyReasons(restorer)).toEqual([FULL]);
      },
    );

    it('§6.5 serial viết rời trong lý do cũng được che như ghi chú công khai', async () => {
      const { item } = await withSerial();
      const admin = await actor('ADMIN');
      await suspendRaw(admin, item.id, { reason: reasonWith('S N M O D X Q 7 K B') }).expect(200);
      await expectMaskedAudit(admin, MASKED, [...PHONES, 'S N M O D']);
    });

    it.each(['DISMISS', 'SUSPEND'] as const)(
      '§6.5 xử lý báo cáo %s: audit che, báo cáo và lịch sử giữ đủ',
      async (outcome) => {
        const { buyer, item } = await withSerial();
        const id = await report(buyer, item.id);
        const admin = await actor('ADMIN');
        await resolveRaw(admin, id, {
          outcome,
          reason: FULL,
          ...(outcome === 'SUSPEND' ? { invalidateReport: true } : {}),
        }).expect(200);
        await expectMaskedAudit(admin, MASKED, [...PHONES, SERIAL]);
        expect((await reportRow(id)).resolution).toBe(FULL);
        expect(await historyReasons(admin)).toEqual([FULL]);
      },
    );

    // Báo cáo ghim phiếu cũ, tin đã sang phiếu mới: serial của cả hai đều không được vào audit.
    it.each(['DISMISS', 'SUSPEND'] as const)(
      '§6.5 xử lý báo cáo %s của phiếu cũ: audit che serial cả hai phiếu',
      async (outcome) => {
        const OLD = 'SNOLD-QK3MA';
        const CURRENT = 'SNNEW-ZT7PD';
        const full = `Tem cũ ${OLD}, tem mới ${CURRENT}, đã đối chiếu`;
        const { buyer, item } = await scenario();
        const first = await prisma.resaleInspection.update({
          where: { id: item.inspectionId },
          data: { serial: OLD },
        });
        const id = await report(buyer, item.id);
        const second = await prisma.resaleInspection.create({
          data: {
            listingId: item.id,
            bookingId: randomUUID(),
            itemSnapshot: first.itemSnapshot!,
            addressSnapshot: first.addressSnapshot!,
            checklistTemplateId,
            results: [],
            serial: CURRENT,
            labelPhotoKey: first.labelPhotoKey,
            grade: 'GOOD',
            submittedAt: new Date(),
            issuedAt: new Date(),
            expiresAt: new Date(Date.now() + 20 * DAY),
          },
        });
        await prisma.resaleListing.update({
          where: { id: item.id },
          data: { currentInspectionId: second.id },
        });
        const admin = await actor('ADMIN');
        await resolveRaw(admin, id, {
          outcome,
          reason: full,
          ...(outcome === 'SUSPEND' ? { invalidateReport: true } : {}),
        }).expect(200);
        await expectMaskedAudit(admin, 'Tem cũ •••••, tem mới •••••, đã đối chiếu', [OLD, CURRENT]);
        expect((await reportRow(id)).resolution).toBe(full);
        expect(await historyReasons(admin)).toEqual([full]);
      },
    );

    // Quyết định theo người dùng không gắn với một tin nên chỉ đòi che số.
    it('§6.5 khóa và mở khóa người dùng: audit che số, khóa và lịch sử giữ đủ', async () => {
      const { seller } = await scenario();
      const full = 'Gọi 0912345678 hoặc 0987 654 321, đã đối chiếu';
      const masked = 'Gọi ••••• hoặc •••••, đã đối chiếu';

      const blocker = await actor('ADMIN');
      await blockRaw(blocker, seller.id, { reason: full }).expect(204);
      await expectMaskedAudit(blocker, masked, PHONES);
      expect(await prisma.resaleUserBlock.findMany({ where: { userId: seller.id } })).toMatchObject(
        [{ reason: full }],
      );
      expect(await historyReasons(blocker)).toEqual([full]);

      const unblocker = await actor('ADMIN');
      await unblockRaw(unblocker, seller.id, { reason: full }).expect(204);
      await expectMaskedAudit(unblocker, masked, PHONES);
      expect(await historyReasons(unblocker)).toEqual([full]);
    });
  });

  // ---------------------------------------------------------------------------------- M5.6

  // §6.5: người bán không được biết ai báo cáo tin của mình, kể cả sau khi admin xử lý.
  it('never reveals the reporter to the seller', async () => {
    const admin = await actor('ADMIN');
    const { seller, buyer, item } = await scenario();
    const secret = `bi-mat-${randomUUID()} máy không giống phiếu`;
    const key = photoKey(buyer.id);
    const id = await report(buyer, item.id, {
      reason: 'NOT_AS_REPORTED',
      description: secret,
      photoKeys: [key],
    });
    await resolveRaw(admin, id, { outcome: 'SUSPEND' }).expect(200);
    await deliver('resale.listing_suspended', [item.id]);

    const notifications = await prisma.notification.findMany({ where: { userId: seller.id } });
    expect(notifications.length).toBeGreaterThan(0);
    const seen = JSON.stringify([
      (await call(seller, 'get', '/resale/my/listings').expect(200)).body,
      (await call(seller, 'get', `/resale/my/listings/${item.id}`).expect(200)).body,
      (await call(seller, 'get', '/notifications').expect(200)).body,
      notifications,
    ]);
    for (const hidden of [buyer.id, buyer.name, secret, id, photoIdOf(key)])
      expect(seen).not.toContain(hidden);
  });

  // ---------------------------------------------------------------------------------- M5.7

  describe('invalidating reports and resolving', () => {
    // §5: tin còn bị treo thì báo RESALE_SUSPENDED trước; bỏ treo rồi thì phiếu đã mất hiệu lực chặn lại.
    async function expectDead(
      seller: Actor,
      item: Awaited<ReturnType<typeof listing>>,
      codes = ['RESALE_REPORT_EXPIRED', 'RESALE_INVALID_TRANSITION'],
    ) {
      expect((await inspectionRow(item.inspectionId)).invalidatedAt).toBeInstanceOf(Date);
      await expectOnMarket(await actor(), item, false);
      const refused = await publishRaw(seller, item.id).expect(409);
      expect(codes).toContain((refused.body as { code: string }).code);
      expect((await row(item.id)).status).not.toBe('PUBLISHED');
    }

    it('restores with invalidateReport without bringing the listing back', async () => {
      const admin = await actor('ADMIN');
      const { seller, item } = await scenario();
      await suspendRaw(admin, item.id).expect(200);
      await restoreRaw(admin, item.id, { reason: REASON, invalidateReport: true }).expect(200);
      expect((await row(item.id)).suspended).toBe(false);
      await expectDead(seller, item);
    });

    it('suspends, invalidates and closes the other open reports of the listing', async () => {
      const admin = await actor('ADMIN');
      const { seller, buyer, item } = await scenario();
      const other = await scenario();
      const id = await report(buyer, item.id);
      const sibling = await report(await actor(), item.id);
      const unrelated = await report(other.buyer, other.item.id);

      const response = await resolveRaw(admin, id, {
        outcome: 'SUSPEND',
        invalidateReport: true,
      }).expect(200);
      expect(adminResaleReportDetailSchema.parse(response.body)).toMatchObject({
        id,
        status: 'ACTIONED',
        listingDetail: {
          id: item.id,
          suspended: true,
          inspection: { invalidated: true, grade: 'GOOD' },
        },
      });
      expect(await reportRow(id)).toMatchObject({ status: 'ACTIONED', resolvedBy: admin.id });
      expect((await reportRow(sibling)).status).not.toBe('OPEN');
      expect((await reportRow(unrelated)).status).toBe('OPEN');
      expect((await row(item.id)).suspended).toBe(true);
      await expectDead(seller, item, ['RESALE_SUSPENDED']);
    });

    it('dismisses without touching the listing, and only once', async () => {
      const admin = await actor('ADMIN');
      const { buyer, item } = await scenario();
      const id = await report(buyer, item.id);
      const invalid = await resolveRaw(admin, id, {
        outcome: 'DISMISS',
        invalidateReport: true,
      }).expect(400);
      expect(invalid.body).toMatchObject({ code: 'VALIDATION_FAILED' });
      expect((await reportRow(id)).status).toBe('OPEN');

      await resolveRaw(admin, id, { outcome: 'DISMISS' }).expect(200);
      expect(await reportRow(id)).toMatchObject({
        status: 'DISMISSED',
        resolvedBy: admin.id,
        resolvedAt: expect.any(Date),
      });
      expect(await row(item.id)).toMatchObject({ status: 'PUBLISHED', suspended: false });
      expect((await inspectionRow(item.inspectionId)).invalidatedAt).toBeNull();
      await expectOnMarket(buyer, item, true);

      for (const outcome of ['DISMISS', 'SUSPEND']) {
        expect((await resolveRaw(admin, id, { outcome }).expect(409)).body).toMatchObject({
          code: 'RESALE_INVALID_TRANSITION',
        });
      }
      expect((await row(item.id)).suspended).toBe(false);
    });

    it('lets only one of two admins resolve the same report', async () => {
      for (let round = 0; round < 5; round++) {
        const [first, second] = await Promise.all([actor('ADMIN'), actor('ADMIN')]);
        const { buyer, item } = await scenario();
        const id = await report(buyer, item.id);
        const [dismiss, suspend] = await Promise.all([
          resolveRaw(first, id, { outcome: 'DISMISS' }),
          resolveRaw(second, id, { outcome: 'SUSPEND' }),
        ]);
        expect([dismiss.status, suspend.status].sort()).toEqual([200, 409]);
        const dismissWon = dismiss.status === 200;
        expect((dismissWon ? suspend : dismiss).body).toMatchObject({
          code: 'RESALE_INVALID_TRANSITION',
        });
        expect(await reportRow(id)).toMatchObject({
          status: dismissWon ? 'DISMISSED' : 'ACTIONED',
          resolvedBy: dismissWon ? first.id : second.id,
        });
        expect((await row(item.id)).suspended).toBe(!dismissWon);
      }
    });
  });

  // ---------------------------------------------------------------------------------- M5.8

  // §6.5: ảnh người báo và ảnh nhãn máy có thể lộ serial, nhà riêng.
  it('serves report photos to admins only, and admins can read label and machine photos', async () => {
    const admin = await actor('ADMIN');
    const { seller, buyer, item } = await scenario();
    const key = photoKey(buyer.id);
    const id = await report(buyer, item.id, { reason: 'NOT_AS_REPORTED', photoKeys: [key] });
    objects.add(item.labelPhotoKey);

    const response = await call(admin, 'get', `/admin/resale/reports/${id}`).expect(200);
    const detail = adminResaleReportDetailSchema.parse(response.body);
    expect(detail).toMatchObject({ reporter: { id: buyer.id, name: buyer.name } });
    expect(detail.photos).toHaveLength(1);
    const { listingDetail } = detail;
    const path = `/resale/media/report/${id}/${detail.photos[0]}`;

    for (const who of [seller, buyer, await actor(), await actor('TECHNICIAN')]) {
      const refused = await call(who, 'get', path);
      expect([403, 404]).toContain(refused.status);
    }
    await request(http)
      .get(API + path)
      .expect(401);

    const inspection = listingDetail.inspection;
    if (!inspection?.labelPhoto) throw new Error('Chi tiết admin thiếu ảnh nhãn máy');
    const [machineKey] = (await row(item.id)).photoKeys;
    for (const [url, expected] of [
      [path, key],
      [`/resale/media/inspection/${item.bookingId}/${inspection.labelPhoto}`, item.labelPhotoKey],
      [`/resale/media/listing/${item.id}/${listingDetail.photos[0]}`, machineKey],
      [`/resale/media/inspection/${item.bookingId}/${inspection.snapshotPhotos[0]}`, machineKey],
    ]) {
      const photo = await call(admin, 'get', url).expect(200);
      expect((photo.body as Buffer).toString()).toBe(expected);
    }
  });

  // ---------------------------------------------------------------------------------- M5.9

  // §5, §6.6: admin khóa tài khoản ở identity thì tin đang đăng rời trang, giao lặp vô hại.
  it('hides the listings of a locked account through the worker', async () => {
    const admin = await actor('ADMIN');
    const { seller, buyer, item } = await scenario();
    const card = await offer(buyer, item.id);
    await call(admin, 'patch', `/admin/users/${seller.id}/status`)
      .send({ status: 'LOCKED', reason: REASON })
      .expect(200);

    await deliver('identity.user_locked', [seller.id]);
    expect(await row(item.id)).toMatchObject({ status: 'HIDDEN', hiddenReason: 'BLOCKED' });
    expect((await offerRow(card.offerId)).status).toBe('CLOSED');
    await expectOnMarket(buyer, item, false);
    const history = () => prisma.resaleListingHistory.count({ where: { listingId: item.id } });
    const before = { history: await history(), version: (await row(item.id)).version };

    await deliver('identity.user_locked', [seller.id], 2);
    expect({ history: await history(), version: (await row(item.id)).version }).toEqual(before);

    // Mở khóa rồi đăng lại: sự kiện khóa cũ giao lại (at-least-once) không được gỡ tin mới đăng.
    await call(admin, 'patch', `/admin/users/${seller.id}/status`)
      .send({ status: 'ACTIVE', reason: REASON })
      .expect(200);
    await prisma.resaleListing.update({
      where: { id: item.id },
      data: { status: 'PUBLISHED', hiddenReason: null },
    });
    await deliver('identity.user_locked', [seller.id]);
    expect((await row(item.id)).status).toBe('PUBLISHED');
    await expectOnMarket(buyer, item, true);
  });

  // ---------------------------------------------------------------------------------- admin lists

  describe('admin lists and stats', () => {
    it('filters listings by every status and by SUSPENDED', async () => {
      const admin = await actor('ADMIN');
      const seller = await actor();
      const statuses = ['DRAFT', 'INSPECTING', 'READY', 'BLOCKED', 'PUBLISHED', 'HIDDEN'] as const;
      const made = new Map<string, string>();
      for (const status of statuses) made.set(status, (await listing(seller, { status })).id);
      const suspended = await listing(seller);
      await suspendRaw(admin, suspended.id).expect(200);
      const mine = new Set([...made.values(), suspended.id]);
      const mineIn = async (status: string) => {
        const items = await walk<AdminResaleListing>(
          admin,
          `/admin/resale/listings?status=${status}`,
          adminResaleListingPageSchema,
        );
        expect(
          items.every((entry) =>
            status === 'SUSPENDED' ? entry.suspended : entry.status === status,
          ),
        ).toBe(true);
        return items
          .map(({ id }) => id)
          .filter((id) => mine.has(id))
          .sort();
      };

      for (const status of statuses) {
        const expected = [made.get(status), ...(status === 'PUBLISHED' ? [suspended.id] : [])];
        expect(await mineIn(status)).toEqual(expected.sort());
      }
      expect(await mineIn('SUSPENDED')).toEqual([suspended.id]);
    });

    it('shows open report counts and the blocked flag of the seller', async () => {
      const admin = await actor('ADMIN');
      const { seller, buyer, item } = await scenario();
      const dismissed = await report(buyer, item.id);
      await report(await actor(), item.id);
      await report(await actor(), item.id);
      await resolveRaw(admin, dismissed, { outcome: 'DISMISS' }).expect(200);

      const read = async () =>
        adminResaleListingDetailSchema.parse(
          (await call(admin, 'get', `/admin/resale/listings/${item.id}`).expect(200)).body,
        );
      expect(await read()).toMatchObject({
        openReports: 2,
        seller: { id: seller.id, name: seller.name, blocked: false },
      });
      await blockRaw(admin, seller.id).expect(204);
      expect((await read()).seller.blocked).toBe(true);
      const listed = (
        await walk<AdminResaleListing>(
          admin,
          '/admin/resale/listings?status=HIDDEN',
          adminResaleListingPageSchema,
        )
      ).find(({ id }) => id === item.id);
      expect(listed).toMatchObject({ openReports: 2, seller: { blocked: true } });
      await unblockRaw(admin, seller.id).expect(204);
      expect((await read()).seller.blocked).toBe(false);
      await call(admin, 'get', `/admin/resale/listings/${randomUUID()}`).expect(404);
    });

    it('pages listings and reports that share one timestamp without loss or repeats', async () => {
      const admin = await actor('ADMIN');
      const createdAt = new Date('2090-01-01T00:00:00.000Z');
      const seller = await actor();
      const listingIds: string[] = [];
      for (let i = 0; i < 7; i++) listingIds.push((await listing(seller, { createdAt })).id);
      const reportIds: string[] = [];
      for (let i = 0; i < 7; i++) {
        const reporter = await actor();
        const created = await prisma.resaleReport.create({
          data: {
            listingId: listingIds[0],
            reporterId: reporter.id,
            reason: 'FRAUD',
            description: DESCRIPTION,
            createdAt,
          },
        });
        reportIds.push(created.id);
      }

      for (const [path, schema, expected] of [
        ['/admin/resale/listings', adminResaleListingPageSchema, listingIds],
        ['/admin/resale/reports?status=OPEN', adminResaleReportPageSchema, reportIds],
      ] as const) {
        const ids = (await walk<{ id: string }>(admin, path, schema, 3)).map(({ id }) => id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids.filter((id) => expected.includes(id)).sort()).toEqual([...expected].sort());
      }
      const dismissed = await walk<{ id: string }>(
        admin,
        '/admin/resale/reports?status=DISMISSED',
        adminResaleReportPageSchema,
      );
      expect(dismissed.filter(({ id }) => reportIds.includes(id))).toEqual([]);
    });

    // §6.2: phiếu chưa nộp không tính; máy sửa xong là đạt vẫn tính là đã trượt lần đầu.
    it('counts submitted and failed reports per technician', async () => {
      const admin = await actor('ADMIN');
      const tech = await actor('TECHNICIAN');
      const seller = await actor();
      for (const grade of ['GOOD', 'FAIR', 'FAILED', 'FAILED'] as const)
        await listing(seller, { technicianId: tech.id, grade });
      for (const grade of ['GOOD', 'FAIR', 'FAILED'] as const) {
        const { inspectionId } = await listing(seller, { technicianId: tech.id, grade });
        await prisma.resaleInspection.update({
          where: { id: inspectionId },
          data: { recheckedAt: new Date(), recheckResults: [], repairedItems: ['Thay bơm xả'] },
        });
      }
      const item = await listing(seller);
      await prisma.resaleInspection.create({
        data: {
          listingId: item.id,
          bookingId: randomUUID(),
          technicianId: tech.id,
          itemSnapshot: snapshot([]),
          addressSnapshot: { ward: 'Phường 1', district: 'Quận 1', city: 'TP.HCM' },
          checklistTemplateId,
        },
      });

      const response = await call(admin, 'get', '/admin/resale/technician-stats').expect(200);
      const stats = resaleTechnicianStatsSchema.parse(response.body);
      expect(stats.filter(({ technicianId }) => technicianId === tech.id)).toEqual([
        {
          technicianId: tech.id,
          name: tech.name,
          reports: 7,
          failed: 5,
          repaired: 3,
          repairedPassed: 2,
        },
      ]);
    });
  });
});
