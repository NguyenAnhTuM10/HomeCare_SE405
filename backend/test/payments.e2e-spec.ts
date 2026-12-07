/**
 * E2E HC-36 gọi HTTP thật và kiểm tra PostgreSQL, Outbox cùng job Redis.
 * IPN được ký bằng helper shared và cùng bộ trường với sandbox theo ADR-0003.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import {
  signVnpParams,
  verifyVnpSignature,
  type BookingPaymentStatus,
  type BookingStatus,
  type CreatePaymentResponse,
  type UserRole,
} from '@homecare/shared';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppConfig } from '../src/common/config/app-config';
import { CoreModule } from '../src/common/core.module';
import { OutboxService } from '../src/common/outbox/outbox.service';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { getQueueToken, jobIdOf, WorkerHost } from '../src/infra/queue';
import { TokenService } from '../src/modules/identity';
import { PaymentsWorkerModule } from '../src/modules/payments';
import { PAYMENT_EXPIRY } from '../src/modules/payments/processor/payment-expiry.job';
import { PaymentExpiryProcessor } from '../src/modules/payments/processor/payment-expiry.processor';

const PAYMENTS_PATH = '/api/v1/payments';
const TOTAL = 215_000;
const EXPIRY_MS = 15 * 60_000;
const payDateFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

describe('Payments API (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let config: AppConfig;
  let ownerId: string;
  let ownerToken: string;
  let otherToken: string;
  let technicianToken: string;
  let serviceId: string;
  let transactionNo = 360_000;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    config = app.get(AppConfig);
    const tokens = app.get(TokenService);

    // Token thật đi qua guards. Chỉ tạo dữ liệu tối thiểu để chuẩn bị booking đã chốt giá.
    const actor = async (role: UserRole) => {
      const { id } = await prisma.user.create({
        data: {
          email: `hc36-${randomUUID()}@example.com`,
          fullName: 'Người dùng kiểm thử thanh toán',
          passwordHash: 'not-used',
          role,
        },
      });
      return { id, token: await tokens.signAccessToken({ id, role }, randomUUID()) };
    };
    const owner = await actor('CUSTOMER');
    ownerId = owner.id;
    ownerToken = owner.token;
    otherToken = (await actor('CUSTOMER')).token;
    technicianToken = (await actor('TECHNICIAN')).token;
    const service = await prisma.service.create({
      data: {
        code: `hc36-${randomUUID()}`,
        domain: 'CLEANING',
        title: 'Dịch vụ kiểm thử thanh toán',
        description: 'Vệ sinh',
        basePrice: 200_000,
        durationMin: 60,
      },
    });
    serviceId = service.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  // Fixture độc lập catalog settings vì HC-36 nhận giá đã lưu sau WORK_DONE.
  const seedBooking = (
    status: BookingStatus = 'WORK_DONE',
    paymentStatus: BookingPaymentStatus = 'UNPAID',
  ) =>
    prisma.booking.create({
      data: {
        code: `HC36-${randomUUID()}`,
        customerId: ownerId,
        serviceId,
        addressSnapshot: {},
        lat: 10.78,
        lng: 106.7,
        scheduledStart: new Date(Date.now() - 7_200_000),
        scheduledEnd: new Date(Date.now() - 3_600_000),
        subtotal: 200_000,
        platformFee: 15_000,
        total: TOTAL,
        status,
        paymentStatus,
      },
    });

  const post = (
    bookingId: string,
    {
      token = ownerToken,
      key = randomUUID(),
      extra = {},
    }: {
      token?: string | null;
      key?: string | null;
      extra?: Record<string, unknown>;
    } = {},
  ) => {
    const call = request(http)
      .post(PAYMENTS_PATH)
      .send({ bookingId, ...extra });
    if (token) call.set('Authorization', `Bearer ${token}`);
    if (key) call.set('Idempotency-Key', key);
    return call;
  };

  const get = (id: string, token = ownerToken) =>
    request(http).get(`${PAYMENTS_PATH}/${id}`).set('Authorization', `Bearer ${token}`);

  const create = async (bookingId: string) => {
    const response = await post(bookingId).expect(201);
    return response.body as CreatePaymentResponse;
  };

  // Tạo lại đúng bộ trường của payment-sandbox/src/ipn/sender.ts rồi ký sau khi áp dụng dữ liệu thử.
  const callbackFor = (paymentUrl: string, overrides: Record<string, string> = {}) => {
    const checkout = new URL(paymentUrl).searchParams;
    const params = {
      vnp_TmnCode: checkout.get('vnp_TmnCode')!,
      vnp_TxnRef: checkout.get('vnp_TxnRef')!,
      vnp_Amount: checkout.get('vnp_Amount')!,
      vnp_OrderInfo: checkout.get('vnp_OrderInfo')!,
      vnp_PayDate: payDateFormat.format(new Date()).replace(/\D/g, ''),
      vnp_TransactionNo: String(++transactionNo),
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_BankCode: 'NCB',
      vnp_CardType: 'ATM',
      ...overrides,
    };
    return { ...params, vnp_SecureHash: signVnpParams(params, config.get('VNPAY_HASH_SECRET')) };
  };

  const ipn = (params: Record<string, string>) =>
    request(http)
      .get(`${PAYMENTS_PATH}/vnpay/ipn`)
      .query(new URLSearchParams(params).toString())
      .expect(200);

  // PAY-7 và CLAUDE.md quy tắc 3–5: chỉ chính chủ có JWT, đúng role, key và body được phép.
  it('rejects missing credentials and keys, technician, another customer and a client amount', async () => {
    const booking = await seedBooking();
    await post(booking.id, { token: null }).expect(401);
    await post(booking.id, { token: technicianToken }).expect(403);
    await post(booking.id, { token: otherToken }).expect(404);
    await post(randomUUID()).expect(404);
    const missingKey = await post(booking.id, { key: null }).expect(400);
    expect(missingKey.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const extraAmount = await post(booking.id, { extra: { amount: 1 } }).expect(400);
    expect(extraAmount.body.code).toBe('VALIDATION_FAILED');
    expect(await prisma.payment.count({ where: { bookingId: booking.id } })).toBe(0);
  });

  // ADR-0009: đã làm xong và chưa trả tiền là điều kiện bắt buộc kể cả khi gọi API trực tiếp.
  it('refuses a booking before WORK_DONE and a booking already PAID', async () => {
    const inProgress = await seedBooking('IN_PROGRESS');
    const paid = await seedBooking('WORK_DONE', 'PAID');
    for (const { id } of [inProgress, paid]) {
      const response = await post(id).expect(409);
      expect(response.body.code).toBe('PAYMENT_NOT_ALLOWED');
      expect(await prisma.payment.count({ where: { bookingId: id } })).toBe(0);
    }
  });

  // [QUAN TRỌNG] Hai key song song cùng lấy tổng từ booking và trả một payment theo PAY-7.
  it('signs the stored booking amount and reuses one live payment across concurrent requests', async () => {
    const booking = await seedBooking();
    const [first, second] = await Promise.all([create(booking.id), create(booking.id)]);
    expect(first).toEqual(second);
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: first.paymentId } });
    expect(payment).toMatchObject({
      amount: booking.total,
      status: 'PENDING',
      provider: 'mock-vnpay',
    });
    expect(payment.expiresAt.getTime() - payment.createdAt.getTime()).toBe(EXPIRY_MS);
    expect(payment.txnRef).toMatch(/^[A-Z0-9]{1,25}$/);
    expect(first).toMatchObject({ amount: TOTAL, expiresAt: payment.expiresAt.toISOString() });
    const url = new URL(first.paymentUrl);
    expect(url.searchParams.get('vnp_Amount')).toBe(String(TOTAL * 100));
    expect(url.searchParams.get('vnp_TxnRef')).toBe(payment.txnRef);
    expect(url.searchParams.get('vnp_ReturnUrl')).toBe(config.get('VNPAY_RETURN_URL'));
    expect(
      verifyVnpSignature(Object.fromEntries(url.searchParams), config.get('VNPAY_HASH_SECRET')),
    ).toBe(true);
    expect(await prisma.payment.count({ where: { bookingId: booking.id } })).toBe(1);
    expect(
      await prisma.auditLog.count({ where: { action: 'payment.created', entityId: payment.id } }),
    ).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: { type: 'payment.created', aggregateId: payment.id },
      }),
    ).toBe(1);
  });

  // Chỉ chủ booking đọc kết quả sau returnUrl; 404 không phân biệt id thiếu và id thuộc khách khác.
  it('returns the owner’s payment and hides it from another customer', async () => {
    const booking = await seedBooking();
    const payment = await create(booking.id);
    const response = await get(payment.paymentId).expect(200);
    expect(response.body).toEqual({
      bookingId: booking.id,
      status: 'PENDING',
      amount: TOTAL,
      paidAt: null,
      expiresAt: payment.expiresAt,
    });
    const other = await get(payment.paymentId, otherToken).expect(404);
    const missing = await get(randomUUID()).expect(404);
    expect(other.body.message).toBe(missing.body.message);
    await get(payment.paymentId, technicianToken).expect(403);
  });

  // IPN không tin query từ trình duyệt: log mọi lần gửi, từ chối dữ liệu lỗi và không ghi chữ ký.
  it('rejects bad signature, amount, reference, merchant and duplicate fields without mutating the payment', async () => {
    const booking = await seedBooking();
    const payment = await create(booking.id);
    const signed = callbackFor(payment.paymentUrl);
    const badHash = (signed.vnp_SecureHash[0] === '0' ? '1' : '0') + signed.vnp_SecureHash.slice(1);
    expect((await ipn({ ...signed, vnp_SecureHash: badHash })).body).toEqual({
      RspCode: '97',
      Message: 'Invalid Checksum',
    });
    expect((await ipn(callbackFor(payment.paymentUrl, { vnp_Amount: '1' }))).body.RspCode).toBe(
      '04',
    );
    expect(
      (await ipn(callbackFor(payment.paymentUrl, { vnp_TxnRef: 'UNKNOWN36' }))).body.RspCode,
    ).toBe('01');
    const otherMerchant = signed.vnp_TmnCode === 'OTHER001' ? 'OTHER002' : 'OTHER001';
    expect(
      (await ipn(callbackFor(payment.paymentUrl, { vnp_TmnCode: otherMerchant }))).body.RspCode,
    ).toBe('99');
    const duplicate = new URLSearchParams(signed);
    duplicate.append('vnp_Amount', signed.vnp_Amount);
    const malformed = await request(http)
      .get(`${PAYMENTS_PATH}/vnpay/ipn`)
      .query(duplicate.toString())
      .expect(200);
    expect(malformed.body.RspCode).toBe('99');

    const events = await prisma.paymentEvent.findMany({
      where: { kind: 'ipn', payload: { path: ['vnp_TxnRef'], equals: signed.vnp_TxnRef } },
    });
    expect(events).toHaveLength(4);
    expect(events.filter(({ signatureValid }) => !signatureValid)).toHaveLength(2);
    for (const { payload } of events) expect(payload).not.toHaveProperty('vnp_SecureHash');
    expect((await get(payment.paymentId).expect(200)).body.status).toBe('PENDING');
  });

  // [QUAN TRỌNG] IPN lặp song song trả 00 và 02 nhưng booking và giao dịch chỉ được cập nhật một lần.
  it('completes and marks the booking paid atomically on one of two identical success callbacks', async () => {
    const booking = await seedBooking();
    const payment = await create(booking.id);
    const signed = callbackFor(payment.paymentUrl);
    const answers = await Promise.all([ipn(signed), ipn(signed)]);
    expect(answers.map(({ body }) => body.RspCode).sort()).toEqual(['00', '02']);

    const saved = await prisma.payment.findUniqueOrThrow({ where: { id: payment.paymentId } });
    expect(saved).toMatchObject({
      status: 'SUCCEEDED',
      paidAt: expect.any(Date),
      providerTxnNo: signed.vnp_TransactionNo,
    });
    expect(await prisma.booking.findUnique({ where: { id: booking.id } })).toMatchObject({
      status: 'COMPLETED',
      paymentStatus: 'PAID',
      version: 1,
    });
    expect(
      await prisma.bookingStatusHistory.findMany({ where: { bookingId: booking.id } }),
    ).toMatchObject([{ from: 'WORK_DONE', to: 'COMPLETED', actorRole: 'SYSTEM' }]);
    expect(
      await prisma.paymentEvent.count({ where: { paymentId: saved.id, signatureValid: true } }),
    ).toBe(2);
    expect(
      await prisma.auditLog.count({ where: { entityId: saved.id, action: 'payment.succeeded' } }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { entityId: booking.id, action: 'booking.status_changed' },
      }),
    ).toBe(1);
    expect(
      await prisma.outboxEvent.findMany({
        where: { aggregateId: saved.id, type: 'payment.succeeded' },
      }),
    ).toMatchObject([
      {
        payload: {
          bookingId: booking.id,
          paymentId: saved.id,
          amount: TOTAL,
          paidAt: saved.paidAt?.toISOString(),
        },
      },
    ]);
  });

  // Lỗi sau khi đã ghi booking phải rollback cả payment, lịch sử, audit và Outbox để IPN thử lại.
  it('rolls back on outbox failure and accepts a retry of the same IPN', async () => {
    const booking = await seedBooking();
    const payment = await create(booking.id);
    const signed = callbackFor(payment.paymentUrl);
    const outbox = app.get(OutboxService);
    const enqueue = outbox.enqueue.bind(outbox);
    const failure = jest.spyOn(outbox, 'enqueue').mockImplementation((tx, event) => {
      if (event.type === 'payment.succeeded')
        return Promise.reject(new Error('outbox unavailable'));
      return enqueue(tx, event);
    });
    try {
      expect((await ipn(signed)).body.RspCode).toBe('99');
    } finally {
      failure.mockRestore();
    }
    expect(await prisma.booking.findUnique({ where: { id: booking.id } })).toMatchObject({
      status: 'WORK_DONE',
      paymentStatus: 'UNPAID',
      version: 0,
    });
    expect((await get(payment.paymentId).expect(200)).body).toMatchObject({
      status: 'PENDING',
      paidAt: null,
    });
    expect(await prisma.bookingStatusHistory.count({ where: { bookingId: booking.id } })).toBe(0);
    expect(
      await prisma.auditLog.count({
        where: { entityId: payment.paymentId, action: 'payment.succeeded' },
      }),
    ).toBe(0);
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: booking.id, type: 'booking.status_changed' },
      }),
    ).toBe(0);
    expect((await ipn(signed)).body.RspCode).toBe('00');
  });

  // Cổng nhận 00 khi lưu hủy/từ chối, booking vẫn chưa thu tiền theo ADR-0009.
  it.each([
    ['24', 'CANCELLED'],
    ['51', 'FAILED'],
  ])(
    'records gateway code %s as %s without completing the booking',
    async (gatewayCode, status) => {
      const booking = await seedBooking();
      const payment = await create(booking.id);
      const signed = callbackFor(payment.paymentUrl, {
        vnp_ResponseCode: gatewayCode,
        vnp_TransactionStatus: '02',
      });
      expect((await ipn(signed)).body.RspCode).toBe('00');
      expect((await ipn(signed)).body.RspCode).toBe('02');
      expect((await get(payment.paymentId).expect(200)).body).toMatchObject({
        status,
        paidAt: null,
      });
      expect(await prisma.booking.findUnique({ where: { id: booking.id } })).toMatchObject({
        status: 'WORK_DONE',
        paymentStatus: 'UNPAID',
      });
    },
  );

  // Phát lại payment.created dùng cùng job; chạy job trên DB thật để kiểm hết hạn và mở lượt mới.
  it('schedules expiry from the committed event and expires only the attempt, once', async () => {
    const booking = await seedBooking();
    const payment = await create(booking.id);
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: { aggregateId: payment.paymentId, type: 'payment.created' },
    });
    const worker = await Test.createTestingModule({ imports: [CoreModule, PaymentsWorkerModule] })
      .overrideProvider(WorkerHost)
      .useValue({})
      .compile();
    const queue = worker.get<Queue>(getQueueToken(PAYMENT_EXPIRY.queueName));
    const jobId = jobIdOf(PAYMENT_EXPIRY.name, payment.paymentId);
    try {
      await worker.init();
      const events = worker.get(EventEmitter2);
      await events.emitAsync(event.type, event.payload);
      await events.emitAsync(event.type, event.payload);
      const job = await queue.getJob(jobId);
      if (!job) throw new Error('Không tìm thấy job hết hạn đã đặt');
      expect(await job.getState()).toBe('delayed');
      expect(job.delay).toBeGreaterThan(0);
      expect(Math.abs(job.timestamp + job.delay - Date.parse(payment.expiresAt))).toBeLessThan(
        1000,
      );

      // Gọi cùng processor hai lần với job thật; điều chỉnh mốc hạn thay vì đợi 15 phút.
      const processor = worker.get(PaymentExpiryProcessor);
      await processor.process(job);
      expect((await get(payment.paymentId).expect(200)).body.status).toBe('PENDING');
      await prisma.payment.update({
        where: { id: payment.paymentId },
        data: { expiresAt: new Date() },
      });
      const late = callbackFor(payment.paymentUrl);
      expect((await ipn(late)).body.RspCode).toBe('02');
      await processor.process(job);
      await processor.process(job);
      expect((await get(payment.paymentId).expect(200)).body.status).toBe('EXPIRED');
      expect(
        await prisma.auditLog.count({
          where: { entityId: payment.paymentId, action: 'payment.expired' },
        }),
      ).toBe(1);
      expect(await prisma.booking.findUnique({ where: { id: booking.id } })).toMatchObject({
        status: 'WORK_DONE',
        paymentStatus: 'UNPAID',
        version: 0,
      });
      expect((await create(booking.id)).paymentId).not.toBe(payment.paymentId);
    } finally {
      await queue.remove(jobId);
      await worker.close();
    }
  });
});
