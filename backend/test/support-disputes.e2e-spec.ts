/**
 * E2E HC-63: khiếu nại của khách và xử lý của admin (module support) trên HTTP, PostgreSQL thật, Outbox và sổ cái.
 * Ảnh bằng chứng: StorageService được giả lập (không cần MinIO). Outbox được giao thủ công cho worker thử
 * nghiệm, giống payments.e2e-spec, vì OutboxRelay không chạy trong bộ e2e.
 * HC-119: thêm luồng REDO -> ca làm lại -> điều phối, dùng WorkerModule thật để kiểm cả việc nạp listener.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import {
  disputeOpenedSchema,
  disputeResolvedSchema,
  disputeDetailSchema,
  technicianReportPhotoMaxBytes,
  type BookingStatus,
  type Dispute,
  type UserRole,
} from '@homecare/shared';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { HttpStatus } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppException } from '../src/common/http/app.exception';
import { OutboxRelay } from '../src/common/outbox/outbox.relay';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { getQueueToken, jobIdOf, WorkerHost } from '../src/infra/queue';
import { StorageService } from '../src/infra/storage';
import { TokenService } from '../src/modules/identity';
import { EARNING_RELEASE } from '../src/modules/payments/processor/earning-release.job';
import { MockVnpayProvider } from '../src/modules/payments/provider/mock-vnpay.provider';
import { GatewayRefundRejectedError } from '../src/modules/payments/provider/payment-provider';
import { NotificationDispatcher } from '../src/modules/notifications/processor/notification.dispatcher';
import { DisputeRepository } from '../src/modules/support/repository/dispute.repository';
import { WorkerModule } from '../src/worker.module';

const API = '/api/v1';
const HOUR_MS = 3_600_000;
const PAID = 200_000;

interface Actor {
  id: string;
  token: string;
}

describe('Disputes (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let worker: TestingModule;
  let queue: Queue;
  let repairId: string;
  let cleaningId: string;
  let inspectionId: string;
  let admin: Actor;
  // Ảnh coi như đã tải lên kho: head() chỉ tìm thấy khóa nằm trong tập này.
  const uploaded = new Set<string>();
  const scheduledJobs = new Set<string>();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    jest
      .spyOn(app.get(StorageService, { strict: false }), 'head')
      .mockImplementation((key) =>
        Promise.resolve(uploaded.has(key) ? { size: 1024, contentType: 'image/jpeg' } : null),
      );

    // Worker thử nghiệm: đủ listener như khi chạy thật, bỏ WorkerHost và tắt các bộ hẹn giờ.
    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(WorkerHost)
      .useValue({})
      .compile();
    worker.useLogger(false);
    await worker.init();
    worker.get(OutboxRelay).onApplicationShutdown();
    worker.get(NotificationDispatcher).onApplicationShutdown();
    queue = worker.get<Queue>(getQueueToken(EARNING_RELEASE.queueName));

    const service = (domain: 'REPAIR' | 'CLEANING' | 'INSPECTION') =>
      prisma.service.create({
        data: {
          code: `HC63-${domain}-${randomUUID()}`,
          domain,
          title: 'Dịch vụ kiểm thử khiếu nại',
          description: 'Dịch vụ cho e2e HC-63',
          basePrice: PAID,
          durationMin: 60,
        },
      });
    repairId = (await service('REPAIR')).id;
    cleaningId = (await service('CLEANING')).id;
    inspectionId = (await service('INSPECTION')).id;
    admin = await actor('ADMIN');
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    jest
      .spyOn(app.get(StorageService, { strict: false }), 'head')
      .mockImplementation((key) =>
        Promise.resolve(uploaded.has(key) ? { size: 1024, contentType: 'image/jpeg' } : null),
      );
    for (const jobId of scheduledJobs) await queue.remove(jobId);
    scheduledJobs.clear();
  });

  afterAll(async () => {
    await worker?.close();
    await app?.close();
  });

  const actor = async (role: UserRole): Promise<Actor> => {
    const user = await prisma.user.create({
      data: {
        email: `hc63-${randomUUID()}@example.com`,
        fullName: 'Người dùng kiểm thử khiếu nại',
        passwordHash: 'not-used',
        role,
        ...(role === 'TECHNICIAN'
          ? {
              technicianCode: `TECH-${randomUUID()}`,
              technicianProfile: { create: { skills: ['REPAIR'] } },
            }
          : {}),
      },
    });
    return {
      id: user.id,
      token: await app.get(TokenService).signAccessToken({ id: user.id, role }, randomUUID()),
    };
  };

  /** Lịch đã COMPLETED cách đây `hoursAgo` giờ, ghi thẳng DB gồm dòng lịch sử mà luồng thật luôn tạo. */
  const booking = async (
    customer: Actor,
    technician: Actor | null,
    {
      hoursAgo = 1,
      domain = 'REPAIR',
      status = 'COMPLETED',
      address = {},
    }: {
      hoursAgo?: number;
      domain?: 'REPAIR' | 'CLEANING' | 'INSPECTION';
      status?: BookingStatus;
      address?: Record<string, string>;
    } = {},
  ) => {
    const row = await prisma.booking.create({
      data: {
        code: `HC63-${randomUUID()}`,
        customerId: customer.id,
        technicianId: technician?.id,
        serviceId: { REPAIR: repairId, CLEANING: cleaningId, INSPECTION: inspectionId }[domain],
        addressSnapshot: address,
        lat: 10.78,
        lng: 106.7,
        scheduledStart: new Date(Date.now() - 48 * HOUR_MS),
        scheduledEnd: new Date(Date.now() - 47 * HOUR_MS),
        status,
        paymentStatus: status === 'COMPLETED' ? 'PAID' : 'UNPAID',
        subtotal: PAID,
        total: PAID,
      },
    });
    if (status === 'COMPLETED') {
      await prisma.bookingStatusHistory.create({
        data: {
          bookingId: row.id,
          from: 'WORK_DONE',
          to: 'COMPLETED',
          actorRole: 'SYSTEM',
          createdAt: new Date(Date.now() - hoursAgo * HOUR_MS),
        },
      });
    }
    return row.id;
  };

  /** Khóa ảnh hợp lệ của khách và đã "tải lên" kho. */
  const photo = (customerId: string) => {
    const key = `disputes/${customerId}/${randomUUID()}.jpg`;
    uploaded.add(key);
    return key;
  };

  const photoIdOf = (key: string) => key.slice(key.lastIndexOf('/') + 1, -'.jpg'.length);

  const body = (customerId: string, bookingId: string, extra: Record<string, unknown> = {}) => ({
    bookingId,
    kind: 'SERVICE_QUALITY',
    description: 'Thợ làm chưa sạch, còn vết bẩn',
    photoKeys: [photo(customerId)],
    ...extra,
  });

  const open = (who: Actor, payload: unknown, key: string | null = randomUUID()) => {
    const call = http_().post(`${API}/disputes`).set('Authorization', `Bearer ${who.token}`);
    if (key) call.set('Idempotency-Key', key);
    return call.send(payload as object);
  };
  const http_ = () => request(http);
  const admin_ = (path: string, method: 'get' | 'post' = 'get', who: Actor = admin) =>
    http_()[method](`${API}/admin/disputes${path}`).set('Authorization', `Bearer ${who.token}`);
  const resolve = (id: string, payload: unknown, key = randomUUID()) =>
    admin_(`/${id}/resolve`, 'post')
      .set('Idempotency-Key', key)
      .send(payload as object);

  /** Khách + thợ + lịch hoàn tất, đã mở khiếu nại. */
  const scenario = async (options: Parameters<typeof booking>[2] = {}) => {
    const customer = await actor('CUSTOMER');
    const technician = await actor('TECHNICIAN');
    const bookingId = await booking(customer, technician, options);
    return { customer, technician, bookingId };
  };
  const opened = async (options: Parameters<typeof booking>[2] = {}) => {
    const s = await scenario(options);
    const res = await open(s.customer, body(s.customer.id, s.bookingId)).expect(201);
    return { ...s, dispute: res.body as Dispute };
  };

  const events = (aggregateId: string, type: string) =>
    prisma.outboxEvent.findMany({ where: { aggregateId, type } });

  // AC1: mở khiếu nại trong 24 giờ, mọi dữ liệu ghi cùng transaction.
  it('opens a dispute within 24 hours with history, audit and outbox', async () => {
    const { customer, bookingId, technician } = await scenario();
    const res = await open(customer, body(customer.id, bookingId)).expect(201);
    const dispute = res.body as Dispute;
    expect(dispute).toMatchObject({
      bookingId,
      customerId: customer.id,
      technicianId: technician.id,
      status: 'OPEN',
      outcome: null,
      kind: 'SERVICE_QUALITY',
    });
    expect(
      await prisma.disputeHistory.findMany({ where: { disputeId: dispute.id } }),
    ).toMatchObject([{ from: null, to: 'OPEN', actorId: customer.id, actorRole: 'CUSTOMER' }]);
    expect(
      await prisma.auditLog.count({ where: { entityId: dispute.id, action: 'dispute.opened' } }),
    ).toBe(1);
    const [event] = await events(dispute.id, 'dispute.opened');
    expect(disputeOpenedSchema.parse(event.payload)).toMatchObject({
      bookingId,
      disputeId: dispute.id,
    });
    // Khách xem lại được qua danh sách và chi tiết của mình.
    const mine = await http_()
      .get(`${API}/disputes/me`)
      .set('Authorization', `Bearer ${customer.token}`)
      .expect(200);
    expect((mine.body as { items: Dispute[] }).items.map((d) => d.id)).toEqual([dispute.id]);
    await http_()
      .get(`${API}/disputes/${dispute.id}`)
      .set('Authorization', `Bearer ${customer.token}`)
      .expect(200);
  });

  // HC-115: ảnh đi qua API (điện thoại ngoài mạng không tới được MinIO), server chuẩn hóa rồi mới ghi kho.
  describe('photo upload', () => {
    const upload = (who: Actor, bytes?: Buffer) => {
      const call = http_()
        .post(`${API}/disputes/photos`)
        .set('Authorization', `Bearer ${who.token}`);
      return bytes ? call.attach('photo', bytes, 'photo') : call;
    };
    const spyPut = () =>
      jest.spyOn(app.get(StorageService, { strict: false }), 'putOnce').mockResolvedValue();

    const png = (width: number, height: number) =>
      sharp({ create: { width, height, channels: 3, background: 'orange' } })
        .png()
        .toBuffer();

    it('stores a resized JPEG under the caller folder and returns only its key', async () => {
      const customer = await actor('CUSTOMER');
      const put = spyPut();
      const res = await upload(customer, await png(2400, 1200)).expect(201);
      const { photoKey } = res.body as { photoKey: string };
      expect(res.body).toEqual({ photoKey });
      expect(photoKey).toMatch(new RegExp(`^disputes/${customer.id}/[0-9a-f-]{36}\\.jpg$`));
      expect(put).toHaveBeenCalledTimes(1);
      const [key, contentType, stored] = put.mock.calls[0];
      expect([key, contentType]).toEqual([photoKey, 'image/jpeg']);
      expect(await sharp(stored).metadata()).toMatchObject({
        format: 'jpeg',
        width: 1920,
        height: 960,
      });
    });

    it('rejects a missing, unreadable or too large file and other roles without storing', async () => {
      const customer = await actor('CUSTOMER');
      const put = spyPut();
      // Ảnh quá 4 MP bị từ chối trước khi giải mã: nhiều ảnh lớn cùng lúc làm API hết RAM.
      for (const bytes of [undefined, Buffer.from('not a photo'), await png(2400, 2000)]) {
        const res = await upload(customer, bytes).expect(400);
        expect((res.body as { code: string }).code).toBe('DISPUTE_PHOTO_MISSING');
      }
      await upload(customer, Buffer.alloc(technicianReportPhotoMaxBytes + 1)).expect(413);
      await upload(await actor('TECHNICIAN'), Buffer.from('x')).expect(403);
      expect(put).not.toHaveBeenCalled();
    });
  });

  // AC2: cửa sổ 24 giờ / 7 ngày bảo hành sửa chữa (mốc completedAt chỉnh trong DB test).
  describe('time window', () => {
    it('allows only WARRANTY_REDO on repair between 24 hours and 7 days', async () => {
      const s = await scenario({ hoursAgo: 30 });
      const wrong = await open(
        s.customer,
        body(s.customer.id, s.bookingId, { kind: 'DAMAGE' }),
      ).expect(409);
      expect((wrong.body as { code: string }).code).toBe('DISPUTE_WINDOW_CLOSED');
      await open(s.customer, body(s.customer.id, s.bookingId, { kind: 'WARRANTY_REDO' })).expect(
        201,
      );
    });

    it('closes cleaning after 24 hours and everything after 7 days', async () => {
      const cleaning = await scenario({ hoursAgo: 30, domain: 'CLEANING' });
      const a = await open(
        cleaning.customer,
        body(cleaning.customer.id, cleaning.bookingId, { kind: 'WARRANTY_REDO' }),
      ).expect(409);
      expect((a.body as { code: string }).code).toBe('DISPUTE_WINDOW_CLOSED');
      const old = await scenario({ hoursAgo: 24 * 7 + 1 });
      const b = await open(
        old.customer,
        body(old.customer.id, old.bookingId, { kind: 'WARRANTY_REDO' }),
      ).expect(409);
      expect((b.body as { code: string }).code).toBe('DISPUTE_WINDOW_CLOSED');
    });
  });

  // Spec resale 6.1: khiếu nại phí kiểm định trong 24 giờ như dịch vụ khác, nhưng không có làm lại miễn phí.
  describe('inspection booking', () => {
    const code = (res: { body: unknown }) => (res.body as { code: string }).code;

    it('accepts a quality complaint but refuses WARRANTY_REDO', async () => {
      const s = await scenario({ domain: 'INSPECTION' });
      const redo = await open(
        s.customer,
        body(s.customer.id, s.bookingId, { kind: 'WARRANTY_REDO' }),
      ).expect(409);
      expect(code(redo)).toBe('DISPUTE_NOT_ALLOWED');
      await open(s.customer, body(s.customer.id, s.bookingId)).expect(201);
    });

    it('refuses the REDO outcome but lets the admin refund', async () => {
      const s = await opened({ domain: 'INSPECTION' });
      await prisma.payment.create({
        data: {
          bookingId: s.bookingId,
          amount: PAID,
          method: 'CASH',
          provider: 'cash',
          status: 'SUCCEEDED',
          txnRef: `HC63${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`,
          paidAt: new Date(),
          expiresAt: new Date(Date.now() + HOUR_MS),
        },
      });
      await admin_(`/${s.dispute.id}/review`, 'post').expect(200);
      const redo = await resolve(s.dispute.id, { outcome: 'REDO', note: 'Làm lại' }).expect(409);
      expect(code(redo)).toBe('DISPUTE_NOT_ALLOWED');
      expect(await events(s.dispute.id, 'dispute.resolved')).toEqual([]);
      const done = await resolve(s.dispute.id, {
        outcome: 'REFUND',
        refundAmount: PAID,
        note: 'Phiếu chấm sai',
      }).expect(200);
      expect(done.body).toMatchObject({ status: 'RESOLVED', outcome: 'REFUND' });
    });
  });

  // AC3: dữ liệu và trạng thái sai bị từ chối đúng mã lỗi.
  describe('rejections', () => {
    const code = (res: { body: unknown }) => (res.body as { code: string }).code;

    it('rejects a booking that is not completed', async () => {
      const s = await scenario({ status: 'WORK_DONE' });
      const res = await open(s.customer, body(s.customer.id, s.bookingId)).expect(409);
      expect(code(res)).toBe('DISPUTE_NOT_ALLOWED');
    });

    it('rejects bad descriptions, photo counts, extra fields and the system-only kind', async () => {
      const s = await scenario();
      const ok = body(s.customer.id, s.bookingId);
      for (const bad of [
        { ...ok, description: 'ngắn' },
        { ...ok, description: undefined },
        { ...ok, photoKeys: [] },
        { ...ok, photoKeys: undefined },
        { ...ok, extra: 'x' },
        { ...ok, customerId: s.customer.id },
        { ...ok, kind: 'CASH_MISMATCH' },
      ]) {
        expect(code(await open(s.customer, bad).expect(400))).toBe('VALIDATION_FAILED');
      }
      expect(await prisma.dispute.count({ where: { bookingId: s.bookingId } })).toBe(0);
    });

    it('rejects photos that do not exist or sit in another folder', async () => {
      const s = await scenario();
      const other = await actor('CUSTOMER');
      const missing = `disputes/${s.customer.id}/${randomUUID()}.jpg`; // chưa tải lên
      const foreign = photo(other.id); // đã tải lên nhưng của người khác
      for (const key of [missing, foreign, `evidence/${randomUUID()}.jpg`]) {
        const res = await open(
          s.customer,
          body(s.customer.id, s.bookingId, { photoKeys: [key] }),
        ).expect(400);
        expect(code(res)).toBe('DISPUTE_PHOTO_MISSING');
      }
    });

    // AC-F2: object tải lên phải là ảnh thật (jpeg, png, webp), không chỉ "tồn tại".
    it('rejects an uploaded object whose content type is not an image', async () => {
      const s = await scenario();
      const html = photo(s.customer.id);
      jest
        .spyOn(app.get(StorageService, { strict: false }), 'head')
        .mockImplementation((key) =>
          Promise.resolve(
            key === html
              ? { size: 1024, contentType: 'text/html' }
              : { size: 1024, contentType: 'image/png' },
          ),
        );
      const res = await open(
        s.customer,
        body(s.customer.id, s.bookingId, { photoKeys: [html] }),
      ).expect(400);
      expect(code(res)).toBe('DISPUTE_PHOTO_MISSING');
      // png và webp vẫn được nhận.
      await open(s.customer, body(s.customer.id, s.bookingId)).expect(201);
    });

    it('requires an Idempotency-Key', async () => {
      const s = await scenario();
      const res = await open(s.customer, body(s.customer.id, s.bookingId), null).expect(400);
      expect(code(res)).toBe('IDEMPOTENCY_KEY_REQUIRED');
    });
  });

  // Chỉ trả photoId của đúng các ảnh đã gắn với khiếu nại, theo thứ tự khách gửi.
  it.each(['admin', 'owner'])('returns dispute photos to the %s', async (role) => {
    const { customer, bookingId } = await scenario();
    const photoKeys = [photo(customer.id), photo(customer.id)];
    const created = await open(customer, body(customer.id, bookingId, { photoKeys })).expect(201);
    const { id } = created.body as Dispute;
    const detail =
      role === 'admin'
        ? admin_(`/${id}`)
        : http_().get(`${API}/disputes/${id}`).set('Authorization', `Bearer ${customer.token}`);
    const res = await detail.expect(200);
    const dispute = disputeDetailSchema.parse(res.body);
    expect(dispute.photoKeys).toEqual(photoKeys);
    expect(dispute.photos).toEqual(photoKeys.map(photoIdOf));
  });

  // HC-115: ảnh được đọc qua API, chỉ chủ khiếu nại và admin xem được, và chỉ ảnh gắn với đúng khiếu nại đó.
  describe('photo download', () => {
    const image = (path: string, who: Actor) =>
      http_().get(`${API}${path}`).set('Authorization', `Bearer ${who.token}`);

    it('streams the photo to the owner and to admin', async () => {
      const { customer, dispute } = await opened();
      const bytes = Buffer.from('jpeg bytes');
      const read = jest
        .spyOn(app.get(StorageService, { strict: false }), 'read')
        .mockResolvedValue(bytes);
      const path = `/${dispute.id}/photos/${photoIdOf(dispute.photoKeys[0])}`;
      for (const res of [
        await image(`/disputes${path}`, customer).expect(200),
        await image(`/admin/disputes${path}`, admin).expect(200),
      ]) {
        expect(res.headers['content-type']).toBe('image/jpeg');
        expect(res.headers['cache-control']).toBe('private, no-store');
        expect(res.body).toEqual(bytes);
      }
      expect(read.mock.calls).toEqual([[dispute.photoKeys[0]], [dispute.photoKeys[0]]]);
    });

    it('refuses strangers, other disputes and unknown photos without reading storage', async () => {
      const s = await opened();
      const other = await opened();
      const read = jest.spyOn(app.get(StorageService, { strict: false }), 'read');
      const mine = photoIdOf(s.dispute.photoKeys[0]);
      const path = `/disputes/${s.dispute.id}/photos`;
      for (const who of [other.customer, s.technician]) {
        await image(`${path}/${mine}`, who).expect(404);
      }
      await http_().get(`${API}${path}/${mine}`).expect(401);
      await image(`/admin${path}/${mine}`, s.customer).expect(403);
      await image(`${path}/not-a-uuid`, s.customer).expect(400);
      // Ảnh của khiếu nại khác không đọc được qua khiếu nại này, kể cả với admin.
      const foreign = photoIdOf(other.dispute.photoKeys[0]);
      await image(`${path}/${foreign}`, s.customer).expect(404);
      await image(`/admin${path}/${foreign}`, admin).expect(404);
      expect(read).not.toHaveBeenCalled();
    });
  });

  // AC4: IDOR (sai chủ là 404, không lộ tồn tại) và phân quyền admin.
  describe('ownership and roles', () => {
    it('answers 404 to other customers and technicians, 403 to customers on admin routes', async () => {
      const s = await opened();
      const stranger = await actor('CUSTOMER');
      const bookingPayload = (who: Actor) => body(who.id, s.bookingId);
      await open(stranger, bookingPayload(stranger)).expect(404);
      await open(s.technician, bookingPayload(s.technician)).expect(404);
      for (const who of [stranger, s.technician]) {
        await http_()
          .get(`${API}/disputes/${s.dispute.id}`)
          .set('Authorization', `Bearer ${who.token}`)
          .expect(404);
      }
      // Danh sách của người khác không chứa khiếu nại này.
      const list = await http_()
        .get(`${API}/disputes/me`)
        .set('Authorization', `Bearer ${stranger.token}`)
        .expect(200);
      expect((list.body as { items: unknown[] }).items).toEqual([]);

      await admin_('', 'get', s.customer).expect(403);
      await admin_(`/${s.dispute.id}`, 'get', s.customer).expect(403);
      await admin_(`/${s.dispute.id}/review`, 'post', s.customer).expect(403);
      await admin_(`/${s.dispute.id}/reject`, 'post', s.customer).send({ note: 'x' }).expect(403);
      await resolve(s.dispute.id, { outcome: 'NO_ACTION', note: 'x' })
        .set('Authorization', `Bearer ${s.customer.token}`)
        .expect(403);
    });
  });

  // AC5: tối đa một khiếu nại đang mở mỗi booking, kể cả hai request đồng thời; gửi lặp cùng khóa trả kết quả cũ.
  describe('one open dispute per booking', () => {
    it('lets exactly one of two concurrent requests win', async () => {
      const s = await scenario();
      const results = await Promise.all([
        open(s.customer, body(s.customer.id, s.bookingId)),
        open(s.customer, body(s.customer.id, s.bookingId)),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const loser = results.find((r) => r.status === 409)!;
      expect((loser.body as { code: string }).code).toBe('DISPUTE_ALREADY_OPEN');
      expect(await prisma.dispute.count({ where: { bookingId: s.bookingId } })).toBe(1);
    });

    it('refuses a second open dispute but allows a new one after the first is closed', async () => {
      const s = await opened();
      const again = await open(s.customer, body(s.customer.id, s.bookingId)).expect(409);
      expect((again.body as { code: string }).code).toBe('DISPUTE_ALREADY_OPEN');
      await admin_(`/${s.dispute.id}/reject`, 'post').send({ note: 'Không đủ căn cứ' }).expect(200);
      // Khiếu nại đã đóng không chặn khiếu nại mới (partial unique index chỉ tính OPEN/REVIEWING).
      await open(s.customer, body(s.customer.id, s.bookingId)).expect(201);
    });

    it('replays the first result for the same Idempotency-Key', async () => {
      const s = await scenario();
      const key = randomUUID();
      const payload = body(s.customer.id, s.bookingId);
      const first = await open(s.customer, payload, key).expect(201);
      const second = await open(s.customer, payload, key).expect(201);
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect((second.body as Dispute).id).toBe((first.body as Dispute).id);
      expect(await prisma.dispute.count({ where: { bookingId: s.bookingId } })).toBe(1);
    });
  });

  // AC6: admin đi qua bảng trạng thái; kết thúc phát dispute.resolved có outcome.
  describe('admin workflow', () => {
    it('moves OPEN -> REVIEWING -> RESOLVED and emits dispute.resolved', async () => {
      const s = await opened();
      // Giải quyết khi còn OPEN (chưa REVIEWING) là bước sai.
      const early = await resolve(s.dispute.id, { outcome: 'NO_ACTION', note: 'sớm' }).expect(409);
      expect((early.body as { code: string }).code).toBe('DISPUTE_INVALID_TRANSITION');

      const reviewing = await admin_(`/${s.dispute.id}/review`, 'post').expect(200);
      expect((reviewing.body as Dispute).status).toBe('REVIEWING');
      await admin_(`/${s.dispute.id}/review`, 'post').expect(409);

      const done = await resolve(s.dispute.id, { outcome: 'REDO', note: 'Hẹn thợ làm lại' }).expect(
        200,
      );
      expect(done.body).toMatchObject({
        status: 'RESOLVED',
        outcome: 'REDO',
        resolutionNote: 'Hẹn thợ làm lại',
      });
      const [event] = await events(s.dispute.id, 'dispute.resolved');
      expect(disputeResolvedSchema.parse(event.payload)).toMatchObject({
        bookingId: s.bookingId,
        outcome: 'REDO',
      });
      expect(
        (
          await prisma.disputeHistory.findMany({
            where: { disputeId: s.dispute.id },
            orderBy: { createdAt: 'asc' },
          })
        ).map((h) => `${h.from}>${h.to}`),
      ).toEqual(['null>OPEN', 'OPEN>REVIEWING', 'REVIEWING>RESOLVED']);
      // Trạng thái cuối: không chuyển tiếp được nữa.
      await admin_(`/${s.dispute.id}/reject`, 'post').send({ note: 'muộn' }).expect(409);
      await resolve(s.dispute.id, { outcome: 'NO_ACTION', note: 'khác' }).expect(409);
      const admin_get = await admin_(`/${s.dispute.id}`).expect(200);
      expect((admin_get.body as Dispute).status).toBe('RESOLVED');
      const listed = await admin_('?status=RESOLVED&limit=50').expect(200);
      expect((listed.body as { items: Dispute[] }).items.some((d) => d.id === s.dispute.id)).toBe(
        true,
      );
    });

    it('rejects from OPEN with a note and reports outcome REJECTED', async () => {
      const s = await opened();
      await admin_(`/${s.dispute.id}/reject`, 'post').send({}).expect(400);
      const res = await admin_(`/${s.dispute.id}/reject`, 'post')
        .send({ note: 'Không đủ căn cứ' })
        .expect(200);
      expect(res.body).toMatchObject({ status: 'REJECTED', outcome: 'REJECTED' });
      const [event] = await events(s.dispute.id, 'dispute.resolved');
      expect(disputeResolvedSchema.parse(event.payload).outcome).toBe('REJECTED');
    });

    it('validates the resolve body', async () => {
      const s = await opened();
      await admin_(`/${s.dispute.id}/review`, 'post').expect(200);
      await resolve(s.dispute.id, { outcome: 'REFUND', note: 'thiếu số tiền' }).expect(400);
      await resolve(s.dispute.id, {
        outcome: 'NO_ACTION',
        refundAmount: 1000,
        note: 'thừa tiền',
      }).expect(400);
      await resolve(s.dispute.id, { outcome: 'REJECTED', note: 'sai outcome' }).expect(400);
      await resolve(s.dispute.id, { outcome: 'NO_ACTION' }).expect(400);
    });
  });

  // AC7: hoàn tiền qua RefundService; lỗi thì khiếu nại giữ REVIEWING và không phát dispute.resolved.
  describe('refund outcome', () => {
    const payment = (bookingId: string, method: 'CASH' | 'GATEWAY') =>
      prisma.payment.create({
        data: {
          bookingId,
          amount: PAID,
          method,
          provider: method === 'CASH' ? 'cash' : 'mock-vnpay',
          status: 'SUCCEEDED',
          txnRef: `HC63${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`,
          providerTxnNo:
            method === 'GATEWAY' ? `${Date.now()}${Math.floor(Math.random() * 1000)}` : null,
          paidAt: new Date(),
          expiresAt: new Date(Date.now() + HOUR_MS),
        },
      });
    const reviewing = async (method: 'CASH' | 'GATEWAY') => {
      const s = await opened();
      const pay = await payment(s.bookingId, method);
      await admin_(`/${s.dispute.id}/review`, 'post').expect(200);
      return { ...s, pay };
    };
    const stillOpen = async (id: string) => {
      // Lỗi hoàn tiền dứt khoát: khiếu nại vẫn REVIEWING và claim đã được gỡ để admin chọn cách khác.
      expect(await prisma.dispute.findUniqueOrThrow({ where: { id } })).toMatchObject({
        status: 'REVIEWING',
        outcome: null,
        refundAmount: null,
      });
      expect(await events(id, 'dispute.resolved')).toEqual([]);
    };

    // Đi qua quyết định REFUND thật để khoản chờ gắn với khiếu nại cần gửi lại.
    const claimedGatewayRefund = async () => {
      const s = await reviewing('GATEWAY');
      const payload = { outcome: 'REFUND', refundAmount: 50_000, note: 'Hoàn một phần' };
      const gateway = jest
        .spyOn(app.get(MockVnpayProvider), 'refund')
        .mockRejectedValue(
          new AppException(
            'DEPENDENCY_UNAVAILABLE',
            'Cổng không trả lời',
            HttpStatus.SERVICE_UNAVAILABLE,
          ),
        );
      const first = await resolve(s.dispute.id, payload).expect(503);
      expect(first.body).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
      expect(gateway).toHaveBeenCalledTimes(1);
      gateway.mockClear();
      const refund = await prisma.refund.findFirstOrThrow({
        where: { paymentId: s.pay.id, disputeId: s.dispute.id, status: 'PENDING' },
      });
      await prisma.refund.update({
        where: { id: refund.id },
        data: { gatewayRequestedAt: new Date(Date.now() - 5 * 60_000) },
      });
      await http_()
        .post(`${API}/payments/refunds/${refund.id}/manual/claim`)
        .auth(admin.token, { type: 'bearer' })
        .expect(200);
      return { ...s, payload, refund, gateway };
    };

    // 503 giữ quyết định hoàn tiền đang chờ để người khác không thể từ chối khiếu nại.
    it('A2 keeps a claimed gateway refund and its dispute pending on decision retry', async () => {
      const { dispute, payload, refund, gateway } = await claimedGatewayRefund();
      expect((await resolve(dispute.id, payload).expect(503)).body).toMatchObject({
        code: 'DEPENDENCY_UNAVAILABLE',
      });
      expect(
        (
          await admin_(`/${dispute.id}/reject`, 'post')
            .send({ note: 'Thử từ chối khi đang hoàn' })
            .expect(409)
        ).body,
      ).toMatchObject({ code: 'DISPUTE_REFUND_IN_PROGRESS' });
      expect(await prisma.dispute.findUniqueOrThrow({ where: { id: dispute.id } })).toMatchObject({
        status: 'REVIEWING',
        outcome: 'REFUND',
      });
      expect(await prisma.refund.findUniqueOrThrow({ where: { id: refund.id } })).toMatchObject({
        status: 'PENDING',
        manualClaimedBy: admin.id,
      });
      expect(await events(dispute.id, 'dispute.resolved')).toEqual([]);
      expect(gateway).not.toHaveBeenCalled();
    });

    // Sau xác nhận thủ công, gửi quyết định lại chỉ đóng khiếu nại bằng khoản hoàn hiện có.
    it('A19 resolves the dispute on retry after manual confirmation without another refund', async () => {
      const { dispute, pay, payload, refund, gateway } = await claimedGatewayRefund();
      await http_()
        .post(`${API}/payments/refunds/${refund.id}/manual`)
        .auth(admin.token, { type: 'bearer' })
        .set('Idempotency-Key', randomUUID())
        .send({ reference: `FT-${randomUUID()}`, note: 'Đã chuyển khoản trả khách' })
        .expect(201);
      expect((await resolve(dispute.id, payload).expect(200)).body).toMatchObject({
        status: 'RESOLVED',
        outcome: 'REFUND',
      });
      expect(await prisma.dispute.findUniqueOrThrow({ where: { id: dispute.id } })).toMatchObject({
        status: 'RESOLVED',
        outcome: 'REFUND',
      });
      expect(await prisma.refund.findMany({ where: { paymentId: pay.id } })).toMatchObject([
        { id: refund.id, disputeId: dispute.id, status: 'SUCCEEDED' },
      ]);
      expect(await events(refund.id, 'refund.succeeded')).toHaveLength(1);
      expect(await events(dispute.id, 'dispute.resolved')).toHaveLength(1);
      expect(gateway).not.toHaveBeenCalled();
    });

    // Khóa của lần hoàn đã bị từ chối được gửi lại khi khiếu nại đang có một khoản hoàn khác chờ xử lý.
    it('A32 follows the refund held by the dispute, not an older failed one with the same key', async () => {
      const s = await reviewing('GATEWAY');
      const payload = { outcome: 'REFUND', refundAmount: 50_000, note: 'Hoàn một phần' };
      const gateway = jest
        .spyOn(app.get(MockVnpayProvider), 'refund')
        .mockRejectedValueOnce(new GatewayRefundRejectedError())
        .mockRejectedValue(
          new AppException(
            'DEPENDENCY_UNAVAILABLE',
            'Cổng không trả lời',
            HttpStatus.SERVICE_UNAVAILABLE,
          ),
        );
      const refusedKey = randomUUID();
      await resolve(s.dispute.id, payload, refusedKey).expect(409);
      await resolve(s.dispute.id, payload).expect(503);
      expect(gateway).toHaveBeenCalledTimes(2);
      await resolve(s.dispute.id, payload, refusedKey).expect(503);
      expect(await prisma.dispute.findUniqueOrThrow({ where: { id: s.dispute.id } })).toMatchObject(
        { status: 'REVIEWING', outcome: 'REFUND' },
      );
      await admin_(`/${s.dispute.id}/reject`, 'post').send({ note: 'Từ chối' }).expect(409);
    });

    it('keeps REVIEWING when the amount exceeds what was paid', async () => {
      const s = await reviewing('CASH');
      const res = await resolve(s.dispute.id, {
        outcome: 'REFUND',
        refundAmount: PAID + 1,
        note: 'Quá số đã trả',
      }).expect(409);
      expect((res.body as { code: string }).code).toBe('REFUND_AMOUNT_EXCEEDED');
      await stillOpen(s.dispute.id);
    });

    it('keeps REVIEWING when the gateway rejects the refund', async () => {
      const s = await reviewing('GATEWAY');
      jest
        .spyOn(app.get(MockVnpayProvider), 'refund')
        .mockRejectedValue(new GatewayRefundRejectedError());
      const res = await resolve(s.dispute.id, {
        outcome: 'REFUND',
        refundAmount: 50_000,
        note: 'Cổng từ chối',
      }).expect(409);
      expect((res.body as { code: string }).code).toBe('REFUND_NOT_ALLOWED');
      await stillOpen(s.dispute.id);
      // Claim đã gỡ nên admin từ chối được ngay sau đó.
      await admin_(`/${s.dispute.id}/reject`, 'post')
        .send({ note: 'Cổng từ chối hoàn' })
        .expect(200);
      expect(
        (await prisma.disputeHistory.findMany({ where: { disputeId: s.dispute.id } })).map(
          (h) => h.note,
        ),
      ).toEqual(expect.arrayContaining(['Hoàn tiền thất bại, gỡ giữ chỗ']));
    });

    // AC-F1 (a): resolve REFUND (cổng chậm) và reject cùng lúc không bao giờ cho ra tiền đã hoàn mà khiếu nại REJECTED.
    it('never refunds money on a rejected dispute when resolve and reject race', async () => {
      const s = await reviewing('GATEWAY');
      jest
        .spyOn(app.get(MockVnpayProvider), 'refund')
        .mockImplementation(() => new Promise((done) => setTimeout(() => done(randomUUID()), 600)));
      const slow = resolve(s.dispute.id, {
        outcome: 'REFUND',
        refundAmount: 50_000,
        note: 'Hoàn',
      }).then((r) => r);
      // Chờ claim ghi xong (cổng còn đang chậm) rồi mới từ chối.
      await new Promise((done) => setTimeout(done, 250));
      const rejected = await admin_(`/${s.dispute.id}/reject`, 'post').send({ note: 'Từ chối' });
      expect(rejected.status).toBe(409);
      expect((rejected.body as { code: string }).code).toBe('DISPUTE_REFUND_IN_PROGRESS');
      // Đổi sang số tiền khác hay outcome khác khi đã claim cũng bị chặn.
      const other = await resolve(s.dispute.id, {
        outcome: 'REFUND',
        refundAmount: 60_000,
        note: 'Khác',
      });
      expect(other.status).toBe(409);
      expect((other.body as { code: string }).code).toBe('DISPUTE_REFUND_IN_PROGRESS');
      expect((await slow).status).toBe(200);
      expect(await prisma.dispute.findUniqueOrThrow({ where: { id: s.dispute.id } })).toMatchObject(
        {
          status: 'RESOLVED',
          outcome: 'REFUND',
        },
      );
      expect(
        await prisma.refund.count({ where: { paymentId: s.pay.id, status: 'SUCCEEDED' } }),
      ).toBe(1);
    });

    // Cùng một cuộc đua nhưng gửi đồng thời hoàn toàn: dù bên nào thắng, bất biến vẫn giữ.
    it('keeps refund and rejection mutually exclusive under a simultaneous race', async () => {
      const s = await reviewing('CASH');
      await Promise.all([
        resolve(s.dispute.id, { outcome: 'REFUND', refundAmount: 50_000, note: 'Hoàn' }),
        admin_(`/${s.dispute.id}/reject`, 'post').send({ note: 'Từ chối' }),
      ]);
      const dispute = await prisma.dispute.findUniqueOrThrow({ where: { id: s.dispute.id } });
      const refunds = await prisma.refund.count({
        where: { paymentId: s.pay.id, status: 'SUCCEEDED' },
      });
      expect(dispute.status === 'REJECTED' ? refunds === 0 : refunds === 1).toBe(true);
    });

    // AC-F1 (b): hoàn tiền xong nhưng bước chuyển RESOLVED lỗi; gửi lại (ghi chú khác, khóa mới) chỉ có một Refund.
    it('finishes a refunded dispute on retry without refunding twice', async () => {
      const s = await reviewing('CASH');
      const repo = app.get(DisputeRepository, { strict: false });
      const real = repo.transitionIfVersion.bind(repo);
      let calls = 0;
      jest.spyOn(repo, 'transitionIfVersion').mockImplementation((...args) => {
        calls += 1;
        // Lần 1 là claim (thật); lần 2 là chuyển RESOLVED: giả lập lỗi sau khi tiền đã hoàn.
        return calls === 2 ? Promise.reject(new Error('db down')) : real(...args);
      });
      await resolve(s.dispute.id, {
        outcome: 'REFUND',
        refundAmount: 50_000,
        note: 'Lần một',
      }).expect(500);
      expect(await prisma.dispute.findUniqueOrThrow({ where: { id: s.dispute.id } })).toMatchObject(
        {
          status: 'REVIEWING',
          outcome: 'REFUND',
        },
      );
      jest.restoreAllMocks();
      const retry = await resolve(s.dispute.id, {
        outcome: 'REFUND',
        refundAmount: 50_000,
        note: 'Lần hai, ghi chú khác',
      }).expect(200);
      expect(retry.body).toMatchObject({
        status: 'RESOLVED',
        resolutionNote: 'Lần hai, ghi chú khác',
      });
      expect(await prisma.refund.count({ where: { paymentId: s.pay.id } })).toBe(1);
      expect(await events(s.dispute.id, 'dispute.resolved')).toHaveLength(1);
    });

    it('refunds through RefundService with the dispute id and replays safely', async () => {
      const s = await reviewing('CASH');
      const key = randomUUID();
      const payload = { outcome: 'REFUND', refundAmount: 50_000, note: 'Hoàn một phần' };
      const first = await resolve(s.dispute.id, payload, key).expect(200);
      expect(first.body).toMatchObject({
        status: 'RESOLVED',
        outcome: 'REFUND',
        refundAmount: 50_000,
      });
      expect(await prisma.refund.findMany({ where: { paymentId: s.pay.id } })).toMatchObject([
        { disputeId: s.dispute.id, amount: 50_000, status: 'SUCCEEDED' },
      ]);
      expect(await events(s.dispute.id, 'dispute.resolved')).toHaveLength(1);
      // Gửi lại cùng khóa: kết quả cũ, không hoàn lần hai, không phát thêm sự kiện.
      const again = await resolve(s.dispute.id, payload, key).expect(200);
      expect(again.headers['idempotent-replayed']).toBe('true');
      // Khóa mới cùng quyết định: khiếu nại đã RESOLVED nên trả kết quả cũ, vẫn một khoản hoàn.
      await resolve(s.dispute.id, payload).expect(200);
      expect(await prisma.refund.count({ where: { paymentId: s.pay.id } })).toBe(1);
      expect(await events(s.dispute.id, 'dispute.resolved')).toHaveLength(1);
    });
  });

  // AC4/AC5: sự kiện cũ không mở thêm khiếu nại, dữ liệu đã mở vẫn xử lý theo luồng chung.
  it.each(['resolve', 'reject'] as const)(
    'allows admin to %s a legacy cash mismatch',
    async (action) => {
      const s = await scenario({ status: 'WORK_DONE' });
      const payload = {
        paymentId: randomUUID(),
        bookingId: s.bookingId,
        customerId: s.customer.id,
        technicianId: s.technician.id,
      };
      await worker.get(EventEmitter2).emitAsync('payment.cash_disputed', payload);
      expect(await prisma.dispute.count({ where: { bookingId: s.bookingId } })).toBe(0);
      const legacy = await prisma.dispute.create({
        data: {
          ...payload,
          kind: 'CASH_MISMATCH',
          description: 'Dữ liệu tiền mặt cũ',
          photoKeys: [],
        },
      });
      const detail = await admin_('/' + legacy.id).expect(200);
      expect(disputeDetailSchema.parse(detail.body)).toMatchObject({
        kind: 'CASH_MISMATCH',
        photos: [],
      });
      if (action === 'resolve') {
        await admin_('/' + legacy.id + '/review', 'post').expect(200);
        await resolve(legacy.id, { outcome: 'NO_ACTION', note: 'Đã liên hệ khách' }).expect(200);
      } else {
        await admin_('/' + legacy.id + '/reject', 'post')
          .send({ note: 'Đã liên hệ khách' })
          .expect(200);
      }
      expect(await prisma.dispute.findUniqueOrThrow({ where: { id: legacy.id } })).toMatchObject({
        status: action === 'resolve' ? 'RESOLVED' : 'REJECTED',
        paymentId: payload.paymentId,
      });
    },
  );

  // AC9: thu nhập KTV bị giữ khi mở khiếu nại và hết giữ khi giải quyết (Outbox giao cho worker thử nghiệm).
  it('holds the technician earning while a dispute is open and frees it after resolution', async () => {
    const s = await scenario();
    const paymentId = randomUUID();
    const emitter = worker.get(EventEmitter2);
    await emitter.emitAsync('payment.succeeded', {
      paymentId,
      bookingId: s.bookingId,
      amount: PAID,
      paidAt: new Date().toISOString(),
    });
    const entry = await prisma.technicianLedgerEntry.findUniqueOrThrow({
      where: { sourceKey: `payment.succeeded:${paymentId}` },
    });
    scheduledJobs.add(jobIdOf(EARNING_RELEASE.name, entry.id));
    const held = async () =>
      (
        (
          await http_()
            .get(`${API}/payments/earnings/me`)
            .set('Authorization', `Bearer ${s.technician.token}`)
            .expect(200)
        ).body as { totals: { held: number } }
      ).totals.held;
    expect(await held()).toBe(0);

    const dispute = (await open(s.customer, body(s.customer.id, s.bookingId)).expect(201))
      .body as Dispute;
    const [openedEvent] = await events(dispute.id, 'dispute.opened');
    await emitter.emitAsync(openedEvent.type, openedEvent.payload);
    expect(await held()).toBeGreaterThan(0);
    expect(
      (await prisma.technicianLedgerEntry.findUniqueOrThrow({ where: { id: entry.id } })).status,
    ).toBe('HELD');

    await admin_(`/${dispute.id}/reject`, 'post').send({ note: 'Không đủ căn cứ' }).expect(200);
    const [resolvedEvent] = await events(dispute.id, 'dispute.resolved');
    await emitter.emitAsync(resolvedEvent.type, resolvedEvent.payload);
    expect(await held()).toBe(0);
    expect(
      (await prisma.technicianLedgerEntry.findUniqueOrThrow({ where: { id: entry.id } })).status,
    ).not.toBe('HELD');
  });

  // HC-119: admin chốt REDO -> worker tạo ca làm lại liên kết ca gốc và đưa vào điều phối.
  describe('redo outcome', () => {
    /** Giao một sự kiện outbox đã commit cho worker, như OutboxRelay làm. */
    const deliver = async (aggregateId: string, type: string) => {
      const [event] = await events(aggregateId, type);
      await worker.get(EventEmitter2).emitAsync(event.type, event.payload, { eventId: event.id });
    };

    /** Khiếu nại đã chốt REDO, ca gốc nằm ở một quận riêng để chỉ thợ của test này là ứng viên. */
    const redoResolved = async () => {
      const district = `HC119-${randomUUID()}`;
      const s = await opened({ address: { line1: '12 Nguyễn Du', district, city: 'HC119' } });
      await admin_(`/${s.dispute.id}/review`, 'post').expect(200);
      await resolve(s.dispute.id, { outcome: 'REDO', note: 'Cử thợ làm lại' }).expect(200);
      return { ...s, district };
    };
    const redosOf = (parentBookingId: string) =>
      prisma.booking.findMany({ where: { parentBookingId } });
    const goOnline = (technician: Actor, district: string, rating: number) =>
      prisma.technicianProfile.update({
        where: { userId: technician.id },
        data: { isOnline: true, serviceAreas: [district], rating },
      });

    // AC1 của HC-119.
    it('creates exactly one free redo waiting for dispatch', async () => {
      const s = await redoResolved();
      expect(await redosOf(s.bookingId)).toEqual([]);

      await deliver(s.dispute.id, 'dispute.resolved');

      expect(await redosOf(s.bookingId)).toMatchObject([
        {
          sourceDisputeId: s.dispute.id,
          customerId: s.customer.id,
          status: 'PENDING_DISPATCH',
          technicianId: null,
          preferredTechnicianId: s.technician.id,
          total: 0,
        },
      ]);
    });

    // AC2 của HC-119: giao lại ngay, rồi giao lại khi ca làm lại đã có thợ.
    // Hai lần tạo tranh nhau cùng lúc: main-flow.e2e-spec (HC-118).
    it('creates no second redo when the event is delivered again', async () => {
      const s = await redoResolved();
      await deliver(s.dispute.id, 'dispute.resolved');
      await deliver(s.dispute.id, 'dispute.resolved');
      const [redo] = await redosOf(s.bookingId);
      await prisma.booking.update({
        where: { id: redo.id },
        data: { status: 'ASSIGNED', technicianId: s.technician.id },
      });
      await deliver(s.dispute.id, 'dispute.resolved');

      expect(await redosOf(s.bookingId)).toMatchObject([{ id: redo.id, status: 'ASSIGNED' }]);
      expect(await events(redo.id, 'booking.created')).toHaveLength(1);
    });

    it.each(['NO_ACTION', 'REJECTED'])('creates no redo for outcome %s', async (outcome) => {
      const s = await opened();
      if (outcome === 'REJECTED') {
        await admin_(`/${s.dispute.id}/reject`, 'post')
          .send({ note: 'Không đủ căn cứ' })
          .expect(200);
      } else {
        await admin_(`/${s.dispute.id}/review`, 'post').expect(200);
        await resolve(s.dispute.id, { outcome, note: 'Đã liên hệ khách' }).expect(200);
      }

      await deliver(s.dispute.id, 'dispute.resolved');

      expect(await redosOf(s.bookingId)).toEqual([]);
    });

    // Thợ khác điểm cao hơn: offer chỉ đến thợ cũ khi đúng là được ưu tiên.
    it.each([
      ['the original technician first', true],
      ['another technician when the original one is offline', false],
    ])('offers the redo to %s', async (_case, originalOnline) => {
      const s = await redoResolved();
      const rival = await actor('TECHNICIAN');
      await goOnline(rival, s.district, 5);
      if (originalOnline) await goOnline(s.technician, s.district, 1);

      await deliver(s.dispute.id, 'dispute.resolved');
      const [redo] = await redosOf(s.bookingId);
      await deliver(redo.id, 'booking.created');

      expect(await prisma.dispatchOffer.findMany({ where: { bookingId: redo.id } })).toMatchObject([
        { technicianId: originalOnline ? s.technician.id : rival.id, status: 'PENDING' },
      ]);
    });
  });
});
