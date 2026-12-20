/**
 * E2E HC-63: khiếu nại của khách và xử lý của admin (module support) trên HTTP, PostgreSQL thật, Outbox và sổ cái.
 * Ảnh bằng chứng: StorageService.head được giả lập (không cần MinIO). Outbox được giao thủ công cho worker thử
 * nghiệm, giống payments.e2e-spec, vì OutboxRelay không chạy trong bộ e2e.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import {
  disputeOpenedSchema,
  disputeResolvedSchema,
  disputeDetailSchema,
  type BookingStatus,
  type Dispute,
  type UserRole,
} from '@homecare/shared';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { CoreModule } from '../src/common/core.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { getQueueToken, jobIdOf, WorkerHost } from '../src/infra/queue';
import { StorageService } from '../src/infra/storage';
import { TokenService } from '../src/modules/identity';
import { EARNING_RELEASE } from '../src/modules/payments/processor/earning-release.job';
import { MockVnpayProvider } from '../src/modules/payments/provider/mock-vnpay.provider';
import { GatewayRefundRejectedError } from '../src/modules/payments/provider/payment-provider';
import { PaymentsWorkerModule } from '../src/modules/payments';
import { SupportWorkerModule } from '../src/modules/support';
import { DisputeRepository } from '../src/modules/support/repository/dispute.repository';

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

    // Worker thử nghiệm: giữ listener thật của payments (thu nhập) và support (tiền mặt lệch), bỏ WorkerHost.
    worker = await Test.createTestingModule({
      imports: [CoreModule, PaymentsWorkerModule, SupportWorkerModule],
    })
      .overrideProvider(WorkerHost)
      .useValue({})
      .compile();
    await worker.init();
    queue = worker.get<Queue>(getQueueToken(EARNING_RELEASE.queueName));

    const service = (domain: 'REPAIR' | 'CLEANING') =>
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
    admin = await actor('ADMIN');
  });

  beforeEach(() => {
    jest
      .spyOn(app.get(StorageService, { strict: false }), 'presignGet')
      .mockImplementation((key) => Promise.resolve(`https://photos.test/${key}`));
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
    }: {
      hoursAgo?: number;
      domain?: 'REPAIR' | 'CLEANING';
      status?: BookingStatus;
    } = {},
  ) => {
    const row = await prisma.booking.create({
      data: {
        code: `HC63-${randomUUID()}`,
        customerId: customer.id,
        technicianId: technician?.id,
        serviceId: domain === 'REPAIR' ? repairId : cleaningId,
        addressSnapshot: {},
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

  const money = (who: Actor, path: string, payload: object) =>
    http_()
      .post(`${API}/payments${path}`)
      .set('Authorization', `Bearer ${who.token}`)
      .set('Idempotency-Key', randomUUID())
      .send(payload);

  const decide = (id: string, decision: 'PAID' | 'UNPAID', who: Actor = admin) =>
    admin_(`/${id}/cash-decision`, 'post', who)
      .set('Idempotency-Key', randomUUID())
      .send({ decision, note: 'Đã đối chiếu bằng chứng' });

  const markWorkDoneAt = (bookingId: string, hoursAgo: number) =>
    prisma.bookingStatusHistory.create({
      data: {
        bookingId,
        from: 'IN_PROGRESS',
        to: 'WORK_DONE',
        actorRole: 'SYSTEM',
        createdAt: new Date(Date.now() - hoursAgo * HOUR_MS),
      },
    });

  // Dùng API thu thật rồi giữ sự kiện để kiểm riêng trước và sau khi worker xử lý.
  const denyCash = async (s: Awaited<ReturnType<typeof scenario>>) => {
    const { bookingId, technician, customer } = s;
    const collected = await money(technician, '/cash/collected', { bookingId }).expect(201);
    const { paymentId } = collected.body as { paymentId: string };
    await money(customer, '/cash/confirm', { bookingId, paid: false }).expect(200);
    const [event] = await events(paymentId, 'payment.cash_disputed');
    return {
      paymentId,
      deliver: () => worker.get(EventEmitter2).emitAsync(event.type, event.payload),
    };
  };

  const reviewCash = async () => {
    const s = await scenario({ status: 'WORK_DONE' });
    const cash = await denyCash(s);
    await cash.deliver();
    const dispute = await prisma.dispute.findUniqueOrThrow({
      where: { paymentId: cash.paymentId },
    });
    await admin_(`/${dispute.id}/review`, 'post').expect(200);
    return { ...s, ...cash, dispute };
  };

  const settlements = (paymentId: string) =>
    prisma.technicianLedgerEntry.findMany({ where: { paymentId, kind: 'CASH_SETTLEMENT' } });

  it('blocks checkout and debt reporting before and after the cash dispute opens', async () => {
    const s = await scenario({ status: 'WORK_DONE' });
    const { bookingId, technician, customer } = s;
    await markWorkDoneAt(bookingId, 25);
    const cash = await denyCash(s);
    expect(await prisma.dispute.count({ where: { bookingId } })).toBe(0);
    const assertBlocked = async () => {
      const checkout = await money(customer, '', { bookingId }).expect(409);
      const report = await money(technician, '/debts/uncollected', { bookingId }).expect(409);
      expect(checkout.body).toMatchObject({ code: 'PAYMENT_NOT_ALLOWED' });
      expect(report.body).toMatchObject({ code: 'PAYMENT_NOT_ALLOWED' });
      const reportable = await http_()
        .get(`${API}/payments/debts/reportable`)
        .set('Authorization', `Bearer ${technician.token}`)
        .expect(200);
      expect(reportable.body).toEqual({ bookings: [] });
    };
    await assertBlocked();
    await cash.deliver();
    await assertBlocked();
  });

  it('settles cash once, closes the dispute and records the admin and events', async () => {
    const { bookingId, paymentId, dispute, customer, technician } = await reviewCash();
    await decide(dispute.id, 'PAID', customer).expect(403);
    await decide(dispute.id, 'PAID', technician).expect(403);
    await admin_(`/${dispute.id}/cash-decision`, 'post')
      .send({ decision: 'PAID', note: 'Đã đối chiếu' })
      .expect(400);
    const first = await decide(dispute.id, 'PAID').expect(200);
    expect(first.body).toMatchObject({ status: 'RESOLVED', outcome: 'CASH_PAID' });
    expect((await decide(dispute.id, 'PAID').expect(200)).body).toEqual(first.body);
    const opposite = await decide(dispute.id, 'UNPAID').expect(409);
    expect(opposite.body).toMatchObject({ code: 'DISPUTE_INVALID_TRANSITION' });
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } })).toMatchObject({
      status: 'COMPLETED',
      paymentStatus: 'PAID',
    });
    expect(await settlements(paymentId)).toMatchObject([{ amount: 160_000 - PAID }]);
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })).toMatchObject({
      status: 'SUCCEEDED',
      cashDecision: 'PAID',
      paidAt: expect.any(Date),
    });
    const [confirmed] = await events(paymentId, 'payment.cash_confirmed');
    expect(confirmed).toBeDefined();
    const [decided] = await events(paymentId, 'payment.cash_decided');
    expect(decided.payload).toMatchObject({
      bookingId,
      paymentId,
      amount: PAID,
      decision: 'PAID',
      customerId: customer.id,
      technicianId: technician.id,
    });
    expect(await events(dispute.id, 'dispute.resolved')).toHaveLength(1);
    expect(
      await prisma.auditLog.findFirstOrThrow({
        where: { entityId: paymentId, action: 'payment.cash_confirmed' },
      }),
    ).toMatchObject({ actorId: admin.id, actorRole: 'ADMIN' });
    await money(technician, '/cash/collected', { bookingId }).expect(409);
  });

  it('reopens gateway checkout after UNPAID and preserves the 24-hour debt rule', async () => {
    const { bookingId, paymentId, dispute, customer, technician } = await reviewCash();
    const work = await markWorkDoneAt(bookingId, 1);
    const response = await decide(dispute.id, 'UNPAID').expect(200);
    expect(response.body).toMatchObject({ status: 'RESOLVED', outcome: 'CASH_UNPAID' });
    const payment = await http_()
      .get(`${API}/payments/booking/${bookingId}`)
      .set('Authorization', `Bearer ${customer.token}`)
      .expect(200);
    expect(payment.body).toMatchObject({ payment: { paymentId, cashDecision: 'UNPAID' } });
    await money(technician, '/cash/collected', { bookingId }).expect(409);
    await money(technician, '/debts/uncollected', { bookingId }).expect(409);
    const checkout = await money(customer, '', { bookingId }).expect(201);
    const { paymentId: gatewayId } = checkout.body as { paymentId: string };
    // Phiên cổng phải hết hạn trước khi báo nợ để kiểm được riêng mốc 24 giờ.
    await prisma.payment.update({
      where: { id: gatewayId },
      data: { expiresAt: new Date(Date.now() - 1000), status: 'FAILED' },
    });
    // Lượt cổng thất bại thành khoản mới nhất, kết luận vẫn phải còn để app không mời lại tiền mặt.
    const afterGateway = await http_()
      .get(`${API}/payments/booking/${bookingId}`)
      .set('Authorization', `Bearer ${customer.token}`)
      .expect(200);
    expect(afterGateway.body).toMatchObject({
      payment: { paymentId: gatewayId, method: 'GATEWAY', cashDecision: 'UNPAID' },
    });
    await prisma.bookingStatusHistory.update({
      where: { id: work.id },
      data: { createdAt: new Date(Date.now() - 25 * HOUR_MS) },
    });
    await money(technician, '/debts/uncollected', { bookingId }).expect(201);
    expect(await settlements(paymentId)).toHaveLength(0);
  });

  it('lets only one admin commit when opposite decisions race', async () => {
    const { dispute, paymentId } = await reviewCash();
    const other = await actor('ADMIN');
    const results = await Promise.all([
      decide(dispute.id, 'PAID'),
      decide(dispute.id, 'UNPAID', other),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(results.find((result) => result.status === 409)?.body).toMatchObject({
      code: 'DISPUTE_INVALID_TRANSITION',
    });
    expect(await events(paymentId, 'payment.cash_decided')).toHaveLength(1);
    expect((await settlements(paymentId)).length).toBeLessThanOrEqual(1);
  });

  it('blocks debt checkout and a cash decision when a legacy open service debt overlaps', async () => {
    const { dispute, customer, technician, bookingId, paymentId } = await reviewCash();
    // Dữ liệu cũ có thể đã sinh nợ trước khi server chặn khoản tiền mặt lệch.
    const debt = await prisma.customerDebt.create({
      data: {
        bookingId,
        customerId: customer.id,
        technicianId: technician.id,
        amount: PAID,
        kind: 'UNPAID_SERVICE',
      },
    });
    const checkout = await money(customer, `/debts/${debt.id}/checkout`, {}).expect(409);
    expect(checkout.body).toMatchObject({ code: 'PAYMENT_NOT_ALLOWED' });
    await decide(dispute.id, 'PAID').expect(409);
    expect(await events(paymentId, 'payment.cash_decided')).toHaveLength(0);
  });

  it('preserves a pre-existing live gateway attempt when cash decision is blocked', async () => {
    const { dispute, bookingId, paymentId } = await reviewCash();
    // Giả lập phiên cổng được tạo trước bản vá để kiểm tra API không hủy phiên âm thầm.
    const gateway = await prisma.payment.create({
      data: {
        bookingId,
        amount: PAID,
        method: 'GATEWAY',
        provider: 'mock-vnpay',
        txnRef: randomUUID(),
        expiresAt: new Date(Date.now() + 15 * 60_000),
      },
    });
    await decide(dispute.id, 'UNPAID').expect(409);
    expect(await events(paymentId, 'payment.cash_decided')).toHaveLength(0);
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: gateway.id } })).toMatchObject({
      status: 'PENDING',
      expiresAt: gateway.expiresAt,
    });
  });

  it('shows and settles a merged mismatch before resolving the original complaint', async () => {
    const s = await opened();
    // Giả lập dữ liệu gộp: khiếu nại dịch vụ đã mở trước khi phát sinh khoản tiền mặt lệch.
    await prisma.booking.update({
      where: { id: s.bookingId },
      data: { status: 'WORK_DONE', paymentStatus: 'UNPAID' },
    });
    const cash = await denyCash(s);
    const { id } = s.dispute;
    const detail = await admin_(`/${id}`).expect(200);
    expect(disputeDetailSchema.parse(detail.body)).toMatchObject({
      kind: 'SERVICE_QUALITY',
      cash: { paymentId: cash.paymentId, amount: PAID, decision: null },
    });
    await cash.deliver();
    await admin_(`/${id}/review`, 'post').expect(200);
    const close = { outcome: 'NO_ACTION', note: 'Đã giải thích cho khách' };
    expect((await resolve(id, close).expect(409)).body).toMatchObject({
      code: 'DISPUTE_CASH_DECISION_REQUIRED',
    });
    const reject = await admin_(`/${id}/reject`, 'post').send({ note: 'Đã xem xét' }).expect(409);
    expect(reject.body).toMatchObject({ code: 'DISPUTE_CASH_DECISION_REQUIRED' });
    const decision = await decide(id, 'UNPAID').expect(200);
    expect(decision.body).toMatchObject({ status: 'REVIEWING', outcome: null });
    expect(await events(id, 'dispute.resolved')).toHaveLength(0);
    await resolve(id, close).expect(200);
    await cash.deliver();
    expect(await prisma.dispute.count({ where: { bookingId: s.bookingId } })).toBe(1);
  });

  it('does not hold an unrelated complaint while cash is still waiting for the customer', async () => {
    const s = await opened();
    await prisma.booking.update({
      where: { id: s.bookingId },
      data: { status: 'WORK_DONE', paymentStatus: 'UNPAID' },
    });
    await money(s.technician, '/cash/collected', { bookingId: s.bookingId }).expect(201);
    await admin_(`/${s.dispute.id}/review`, 'post').expect(200);
    await resolve(s.dispute.id, { outcome: 'NO_ACTION', note: 'Đã giải thích' }).expect(200);
  });

  it('rolls back both payment and dispute if writing history fails', async () => {
    const { bookingId, paymentId, dispute } = await reviewCash();
    jest
      .spyOn(app.get(DisputeRepository), 'addHistory')
      .mockRejectedValueOnce(new Error('history'));
    await decide(dispute.id, 'PAID').expect(500);
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } })).toMatchObject({
      status: 'WORK_DONE',
      paymentStatus: 'UNPAID',
    });
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })).toMatchObject({
      status: 'FAILED',
      cashDecision: null,
      paidAt: null,
    });
    expect(await prisma.dispute.findUniqueOrThrow({ where: { id: dispute.id } })).toMatchObject({
      status: 'REVIEWING',
      outcome: null,
      version: dispute.version + 1,
    });
    expect(await settlements(paymentId)).toHaveLength(0);
    expect(await events(paymentId, 'payment.cash_confirmed')).toHaveLength(0);
    expect(await events(paymentId, 'payment.cash_decided')).toHaveLength(0);
    expect(await events(dispute.id, 'dispute.resolved')).toHaveLength(0);
    await decide(dispute.id, 'PAID').expect(200);
  });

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

  it('issues an upload url under the caller folder', async () => {
    const customer = await actor('CUSTOMER');
    const res = await http_()
      .post(`${API}/disputes/photos`)
      .set('Authorization', `Bearer ${customer.token}`)
      .expect(201);
    const { photoKey, uploadUrl } = res.body as { photoKey: string; uploadUrl: string };
    expect(photoKey).toMatch(new RegExp(`^disputes/${customer.id}/[0-9a-f-]{36}\\.jpg$`));
    expect(uploadUrl).toContain(photoKey);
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

  // Chỉ trả URL của đúng các ảnh đã gắn với khiếu nại, theo thứ tự khách gửi.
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
    expect(dispute.photos).toEqual(
      photoKeys.map((key) => ({ key, url: `https://photos.test/${key}` })),
    );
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
      // Trả 404 phải chặn cả việc ký URL để không cấp quyền đọc ảnh cho người khác.
      expect(app.get(StorageService, { strict: false }).presignGet).not.toHaveBeenCalled();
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

  // AC8: tiền mặt lệch tự mở khiếu nại CASH_MISMATCH, phát lại không tạo bản thứ hai.
  it('opens one CASH_MISMATCH dispute per replayed payment.cash_disputed', async () => {
    const s = await scenario({ status: 'WORK_DONE' });
    const payload = {
      paymentId: randomUUID(),
      bookingId: s.bookingId,
      customerId: s.customer.id,
      technicianId: s.technician.id,
    };
    const emitter = worker.get(EventEmitter2);
    await emitter.emitAsync('payment.cash_disputed', payload);
    await emitter.emitAsync('payment.cash_disputed', payload);
    await Promise.all([
      emitter.emitAsync('payment.cash_disputed', payload),
      emitter.emitAsync('payment.cash_disputed', payload),
    ]);
    const rows = await prisma.dispute.findMany({ where: { bookingId: s.bookingId } });
    expect(rows).toMatchObject([
      {
        kind: 'CASH_MISMATCH',
        status: 'OPEN',
        paymentId: payload.paymentId,
        customerId: s.customer.id,
        technicianId: s.technician.id,
        photoKeys: [],
      },
    ]);
    // Khiếu nại lệch tiền do hệ thống mở không có ảnh bằng chứng.
    const detail = await admin_(`/${rows[0].id}`).expect(200);
    expect(disputeDetailSchema.parse(detail.body).photos).toEqual([]);
    expect(await events(rows[0].id, 'dispute.opened')).toHaveLength(1);
    expect(await prisma.disputeHistory.count({ where: { disputeId: rows[0].id } })).toBe(1);
    expect(
      await prisma.auditLog.count({ where: { entityId: rows[0].id, action: 'dispute.opened' } }),
    ).toBe(1);
  });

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
});
