/**
 * E2E HC-36/HC-105/HC-57 dùng HTTP, PostgreSQL, Outbox và job Redis.
 * Kiểm IPN, xác nhận tiền mặt và các bước giải ngân thu nhập theo ADR-0009.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import {
  mobilePaymentReturnUrl,
  paymentSucceededSchema,
  technicianCollectionSchema,
  signVnpParams,
  verifyVnpSignature,
  type BookingPaymentStatus,
  type BookingStatus,
  type CashPaymentResponse,
  type CreatePaymentResponse,
  type MyEarnings,
  type UserRole,
  type WeeklyPayouts,
} from '@homecare/shared';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Job, Queue } from 'bullmq';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppConfig } from '../src/common/config/app-config';
import { CoreModule } from '../src/common/core.module';
import { OutboxService } from '../src/common/outbox/outbox.service';
import { PrismaService } from '../src/common/prisma/prisma.service';
import type { OutboxEvent } from '../src/generated/prisma/client';
import { getQueueToken, jobIdOf, WorkerHost } from '../src/infra/queue';
import { TokenService } from '../src/modules/identity';
import { PaymentsWorkerModule, RefundService } from '../src/modules/payments';
import { CASH_AUTO_CONFIRM } from '../src/modules/payments/processor/cash-auto-confirm.job';
import { CashAutoConfirmProcessor } from '../src/modules/payments/processor/cash-auto-confirm.processor';
import { EARNING_RELEASE } from '../src/modules/payments/processor/earning-release.job';
import { EarningReleaseProcessor } from '../src/modules/payments/processor/earning-release.processor';
import { PAYMENT_EXPIRY } from '../src/modules/payments/processor/payment-expiry.job';
import { MockVnpayProvider } from '../src/modules/payments/provider/mock-vnpay.provider';
import { PaymentExpiryProcessor } from '../src/modules/payments/processor/payment-expiry.processor';
import { GatewayRefundRejectedError } from '../src/modules/payments/provider/payment-provider';

const PAYMENTS_PATH = '/api/v1/payments';
const TOTAL = 215_000;
const EXPIRY_MS = 15 * 60_000;
const CASH_AUTO_CONFIRM_MS = 24 * 60 * 60_000;
const EARNING_HOLD_MS = 24 * 60 * 60_000;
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
  let technicianId: string;
  let technicianToken: string;
  let otherTechnicianToken: string;
  let serviceId: string;
  let transactionNo = 360_000;

  // Token thật đi qua guards. Tạo dữ liệu tối thiểu để phân biệt sổ cái của từng KTV.
  const seedActor = async (role: UserRole) => {
    const { id } = await prisma.user.create({
      data: {
        email: `payments-${randomUUID()}@example.com`,
        fullName: 'Người dùng kiểm thử thanh toán',
        passwordHash: 'not-used',
        role,
      },
    });
    return { id, token: await app.get(TokenService).signAccessToken({ id, role }, randomUUID()) };
  };

  const seedTechnician = async () => {
    const technician = await seedActor('TECHNICIAN');
    await prisma.technicianProfile.create({
      data: { userId: technician.id, skills: ['CLEANING'], serviceAreas: [] },
    });
    return technician;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    config = app.get(AppConfig);
    const owner = await seedActor('CUSTOMER');
    ownerId = owner.id;
    ownerToken = owner.token;
    otherToken = (await seedActor('CUSTOMER')).token;
    // HC-105: cả hai đều có quyền KTV, chỉ một người được gán qua TechnicianProfile.
    const assignedTechnician = await seedTechnician();
    technicianId = assignedTechnician.id;
    technicianToken = assignedTechnician.token;
    otherTechnicianToken = (await seedActor('TECHNICIAN')).token;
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
  // Các lịch của cùng thợ không được trùng giờ, kể cả khi chạy cả bộ test tiền mặt.
  let nextSlot = Date.now() - 3_600_000;
  const seedBooking = (
    status: BookingStatus = 'WORK_DONE',
    paymentStatus: BookingPaymentStatus = 'UNPAID',
    assignedTechnicianId?: string,
    discount = 0,
  ) => {
    const scheduledEnd = new Date(nextSlot);
    nextSlot -= 3_600_000;
    return prisma.booking.create({
      data: {
        code: `HC36-${randomUUID()}`,
        customerId: ownerId,
        serviceId,
        addressSnapshot: {},
        lat: 10.78,
        lng: 106.7,
        scheduledStart: new Date(nextSlot),
        scheduledEnd,
        subtotal: 200_000,
        platformFee: 15_000,
        // HC-57: giá thanh toán có thể giảm theo voucher, nhưng G dùng tính E vẫn giữ nguyên.
        discount,
        total: TOTAL - discount,
        status,
        paymentStatus,
        technicianId: assignedTechnicianId,
      },
    });
  };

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

  // Dùng key mới mặc định để ca lặp kiểm cả chốt nghiệp vụ sau lớp idempotency HTTP.
  const postCash = (
    action: 'collected' | 'confirm',
    body: Record<string, unknown>,
    {
      token = action === 'collected' ? technicianToken : ownerToken,
      key = randomUUID(),
    }: { token?: string | null; key?: string | null } = {},
  ) => {
    const call = request(http).post(`${PAYMENTS_PATH}/cash/${action}`).send(body);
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

  it('restricts the latest payment for a booking to the owning customer', async () => {
    const { id } = await seedBooking();
    const route = `${PAYMENTS_PATH}/booking/${id}`;
    const read = (token: string, path = route) =>
      request(http).get(path).set('Authorization', `Bearer ${token}`);

    await request(http).get(route).expect(401);
    const forbidden = await read(technicianToken).expect(403);
    expect(forbidden.body.code).toBe('FORBIDDEN');
    const hidden = await read(otherToken).expect(404);
    expect(hidden.body.code).toBe('NOT_FOUND');
    const missing = await read(ownerToken, `${PAYMENTS_PATH}/booking/${randomUUID()}`).expect(404);
    expect(missing.body.code).toBe('NOT_FOUND');
    const invalid = await read(ownerToken, `${PAYMENTS_PATH}/booking/invalid`).expect(400);
    expect(invalid.body.code).toBe('VALIDATION_FAILED');
    await read(ownerToken).expect(200, { payment: null });

    const created = await create(id);
    const pending = await read(ownerToken).expect(200);
    expect(pending.body.payment).toMatchObject({
      bookingId: id,
      paymentId: created.paymentId,
      method: 'GATEWAY',
      status: 'PENDING',
      amount: TOTAL,
    });
    await ipn(callbackFor(created.paymentUrl));
    const settled = await read(ownerToken).expect(200);
    expect(settled.body.payment).toMatchObject({ status: 'SUCCEEDED', amount: TOTAL });
  });

  it('signs the fixed app return URL without accepting an arbitrary destination', async () => {
    const { id } = await seedBooking();
    const invalid = await post(id, { extra: { returnTo: 'https://example.test/' } }).expect(400);
    expect(invalid.body.code).toBe('VALIDATION_FAILED');
    const response = await post(id, { extra: { returnTo: 'MOBILE' } }).expect(201);
    const url = new URL((response.body as CreatePaymentResponse).paymentUrl);
    expect(url.searchParams.get('vnp_ReturnUrl')).toBe(mobilePaymentReturnUrl(id));
    expect(
      verifyVnpSignature(Object.fromEntries(url.searchParams), config.get('VNPAY_HASH_SECRET')),
    ).toBe(true);
    const payment = await get(response.body.paymentId).expect(200);
    expect(payment.body.status).toBe('PENDING');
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
  it('reserves pending gateway refunds against the paid amount', async () => {
    const admin = await seedActor('ADMIN');
    const booking = await seedBooking();
    const payment = await create(booking.id);
    expect((await ipn(callbackFor(payment.paymentUrl))).body.RspCode).toBe('00');
    await prisma.refund.create({
      data: {
        paymentId: payment.paymentId,
        status: 'PENDING',
        amount: TOTAL - 1,
        reason: 'Awaiting gateway',
      },
    });

    const response = await request(http)
      .post(PAYMENTS_PATH + '/refunds')
      .set('Authorization', 'Bearer ' + admin.token)
      .set('Idempotency-Key', randomUUID())
      .send({ bookingId: booking.id, amount: 2, reason: 'Partial refund' })
      .expect(409);
    expect(response.body.code).toBe('REFUND_AMOUNT_EXCEEDED');
    expect(await prisma.refund.count({ where: { paymentId: payment.paymentId } })).toBe(1);
  });

  // HC-62: cổng từ chối thì khoản hoàn đóng ở FAILED và trả lại hạn mức cho quyết định sau.
  it('closes a rejected gateway refund and frees its amount', async () => {
    const admin = await seedActor('ADMIN');
    const booking = await seedBooking();
    const payment = await create(booking.id);
    expect((await ipn(callbackFor(payment.paymentUrl))).body.RspCode).toBe('00');
    const disputeId = randomUUID();
    const refundService = app.get(RefundService);
    const decide = (idempotencyKey: string) =>
      refundService.refund({
        bookingId: booking.id,
        amount: TOTAL,
        reason: 'Dispute decision',
        disputeId,
        actor: { id: admin.id, role: 'ADMIN' },
        idempotencyKey,
      });
    const gateway = jest
      .spyOn(app.get(MockVnpayProvider), 'refund')
      .mockRejectedValue(new GatewayRefundRejectedError());
    try {
      const key = randomUUID();
      await expect(decide(key)).rejects.toMatchObject({ code: 'REFUND_NOT_ALLOWED' });
      const failed = await prisma.refund.findFirstOrThrow({
        where: { paymentId: payment.paymentId },
      });
      expect(failed).toMatchObject({ status: 'FAILED', disputeId: null, succeededAt: null });
      expect(
        await prisma.auditLog.findMany({ where: { entityId: failed.id, action: 'refund.failed' } }),
      ).toMatchObject([{ actorId: admin.id, metadata: { disputeId } }]);
      expect(
        await prisma.outboxEvent.findMany({
          where: { aggregateId: failed.id, type: 'refund.failed' },
        }),
      ).toMatchObject([{ payload: { refundId: failed.id, amount: TOTAL, disputeId } }]);
      expect(
        await prisma.payment.findUniqueOrThrow({ where: { id: payment.paymentId } }),
      ).toMatchObject({ status: 'SUCCEEDED' });
      expect(
        await prisma.technicianLedgerEntry.count({
          where: { paymentId: payment.paymentId, kind: 'REFUND_RECOVERY' },
        }),
      ).toBe(0);

      // Cùng khóa: trả lại kết quả cũ, không gọi cổng lần nữa.
      await expect(decide(key)).rejects.toMatchObject({ code: 'REFUND_NOT_ALLOWED' });
      expect(gateway).toHaveBeenCalledTimes(1);

      // Khóa mới, cùng khiếu nại: hoàn đủ số tiền vì khoản FAILED không còn chiếm hạn mức.
      gateway.mockResolvedValue('accepted');
      await expect(decide(randomUUID())).resolves.toMatchObject({ amount: TOTAL });
    } finally {
      gateway.mockRestore();
    }
  });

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

  describe('technician earnings (HC-57)', () => {
    const EARNINGS_PATH = `${PAYMENTS_PATH}/earnings`;
    const DISCOUNT = 40_000;
    const EXPECTED_EARNING = 160_000;
    const scheduledJobs = new Set<string>();
    let worker: TestingModule;
    let queue: Queue;

    beforeAll(async () => {
      // Giữ listener và Redis thật; gọi processor chủ động để kiểm hạn mà không đợi 24 giờ.
      worker = await Test.createTestingModule({ imports: [CoreModule, PaymentsWorkerModule] })
        .overrideProvider(WorkerHost)
        .useValue({})
        .compile();
      await worker.init();
      queue = worker.get<Queue>(getQueueToken(EARNING_RELEASE.queueName));
    });

    afterEach(async () => {
      for (const jobId of scheduledJobs) await queue.remove(jobId);
      scheduledJobs.clear();
    });

    afterAll(async () => {
      await worker?.close();
    });

    // Phát từ dòng Outbox đã commit qua cùng EventEmitter mà relay dùng, giới hạn đúng dữ liệu của ca.
    const deliver = (event: Pick<OutboxEvent, 'type' | 'payload'>) =>
      worker.get(EventEmitter2).emitAsync(event.type, event.payload);

    const payBooking = async (assignedTechnicianId = technicianId) => {
      const booking = await seedBooking('WORK_DONE', 'UNPAID', assignedTechnicianId, DISCOUNT);
      const payment = await create(booking.id);
      expect((await ipn(callbackFor(payment.paymentUrl))).body.RspCode).toBe('00');
      return prisma.outboxEvent.findFirstOrThrow({
        where: { aggregateId: payment.paymentId, type: 'payment.succeeded' },
      });
    };

    const findEntry = (paymentId: string) =>
      prisma.technicianLedgerEntry.findUniqueOrThrow({
        where: { sourceKey: `payment.succeeded:${paymentId}` },
      });

    const recordPayment = async (event: OutboxEvent, replay = false) => {
      await deliver(event);
      const entry = await findEntry(event.aggregateId);
      scheduledJobs.add(jobIdOf(EARNING_RELEASE.name, entry.id));
      if (replay) await deliver(event);
      return { ...entry, bookingId: paymentSucceededSchema.parse(event.payload).bookingId };
    };

    const findJob = async (entryId: string) => {
      const job = await queue.getJob(jobIdOf(EARNING_RELEASE.name, entryId));
      if (!job) throw new Error('Không tìm thấy job giải ngân đã đặt');
      return job;
    };

    // Chỉ chỉnh mốc trên fixture để mô phỏng đã qua 24 giờ mà vẫn chạy processor trên PostgreSQL thật.
    const makeDue = (id: string) =>
      prisma.technicianLedgerEntry.update({ where: { id }, data: { availableAt: new Date() } });

    const confirm = (
      bookingId: string,
      { token = ownerToken, key = randomUUID(), extra = {} } = {},
    ) =>
      request(http)
        .post(`${EARNINGS_PATH}/confirm-satisfaction`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', key)
        .send({ bookingId, ...extra });

    const getMine = (token: string) =>
      request(http).get(`${EARNINGS_PATH}/me`).set('Authorization', `Bearer ${token}`);

    const releaseEvents = (entryId: string) =>
      prisma.outboxEvent.findMany({
        where: { aggregateId: entryId, type: 'ledger.earning_released' },
      });

    const disputeEvent = async (
      type: 'dispute.opened' | 'dispute.resolved',
      bookingId: string,
      disputeId: string,
    ) => {
      const payload = {
        bookingId,
        disputeId,
        occurredAt: new Date().toISOString(),
        ...(type === 'dispute.resolved' ? { outcome: 'NO_REFUND' } : {}),
      };
      await prisma.$transaction((tx) =>
        app
          .get(OutboxService)
          .enqueue(tx, { aggregateType: 'dispute', aggregateId: disputeId, type, payload }),
      );
      const event = await prisma.outboxEvent.findFirstOrThrow({
        where: { aggregateId: disputeId, type },
      });
      await deliver(event);
      return event;
    };

    // AC1/AC2: một bút toán từ G dù T có voucher, job chưa tới hạn giữ nguyên và job lặp chỉ giải ngân một lần.
    it('records and releases one earning from a replayed gateway payment', async () => {
      const event = await payBooking();
      const {
        bookingId,
        paidAt,
        amount: charged,
        paymentId,
      } = paymentSucceededSchema.parse(event.payload);
      expect(charged).toBe(TOTAL - DISCOUNT);
      const entry = await recordPayment(event, true);
      expect(entry).toMatchObject({
        bookingId,
        technicianId,
        paymentId,
        kind: 'EARNING',
        amount: EXPECTED_EARNING,
        status: 'PENDING',
        releasedAt: null,
        availableAt: new Date(Date.parse(paidAt) + EARNING_HOLD_MS),
      });
      expect(await prisma.technicianLedgerEntry.count({ where: { bookingId } })).toBe(1);
      expect(
        await prisma.auditLog.count({
          where: { entityId: entry.id, action: 'ledger.earning_recorded' },
        }),
      ).toBe(1);
      const job = await findJob(entry.id);
      expect(await job.getState()).toBe('delayed');
      expect(Math.abs(job.timestamp + job.delay - entry.availableAt.getTime())).toBeLessThan(1000);
      const processor = worker.get(EarningReleaseProcessor);
      await processor.process(job);
      expect((await findEntry(paymentId)).status).toBe('PENDING');
      expect(await releaseEvents(entry.id)).toEqual([]);

      await makeDue(entry.id);
      await Promise.all([processor.process(job), processor.process(job)]);
      const released = await findEntry(paymentId);
      expect(released).toMatchObject({ status: 'AVAILABLE', amount: EXPECTED_EARNING });
      expect(released.releasedAt).toBeInstanceOf(Date);
      expect(await releaseEvents(entry.id)).toMatchObject([
        {
          payload: {
            entryId: entry.id,
            technicianId,
            bookingId,
            paymentId,
            amount: EXPECTED_EARNING,
          },
        },
      ]);
      expect(
        await prisma.auditLog.count({
          where: { entityId: entry.id, action: 'ledger.earning_released' },
        }),
      ).toBe(1);
    });

    // AC3: 404 với người ngoài, 409 trước khi hoàn tất, body strict và hai lần xác nhận chỉ phát một sự kiện.
    it('releases early only for the customer who owns a completed booking', async () => {
      const incomplete = await seedBooking();
      await confirm(incomplete.id)
        .expect(409)
        .expect(({ body }) => {
          expect(body.code).toBe('EARNING_NOT_READY');
        });
      const event = await payBooking();
      const entry = await recordPayment(event);
      await request(http)
        .post(`${EARNINGS_PATH}/confirm-satisfaction`)
        .send({ bookingId: entry.bookingId })
        .expect(401);
      await confirm(entry.bookingId, { token: otherToken }).expect(404);
      await confirm(entry.bookingId, { token: technicianToken }).expect(403);
      await confirm(entry.bookingId, { extra: { amount: 1 } }).expect(400);
      const key = randomUUID();
      const { body } = await confirm(entry.bookingId, { key }).expect(200);
      expect(body).toMatchObject({ id: entry.id, status: 'AVAILABLE', amount: EXPECTED_EARNING });
      expect(Date.parse(String(body.releasedAt))).toBeLessThan(entry.availableAt.getTime());
      expect((await confirm(entry.bookingId, { key }).expect(200)).body).toEqual(body);
      expect((await confirm(entry.bookingId).expect(200)).body).toEqual(body);
      await disputeEvent('dispute.opened', entry.bookingId, randomUUID());
      expect((await findEntry(event.aggregateId)).status).toBe('AVAILABLE');
      expect(await releaseEvents(entry.id)).toHaveLength(1);
    });

    // Quy tắc 5: lỗi ghi Outbox phải rollback cả trạng thái và audit, key cũ thử lại được.
    it('rolls back early release when the outbox write fails', async () => {
      const event = await payBooking();
      const entry = await recordPayment(event);
      const outbox = app.get(OutboxService);
      const failure = jest
        .spyOn(outbox, 'enqueue')
        .mockRejectedValueOnce(new Error('outbox unavailable'));
      const key = randomUUID();
      try {
        await confirm(entry.bookingId, { key }).expect(500);
      } finally {
        failure.mockRestore();
      }
      expect((await findEntry(event.aggregateId)).status).toBe('PENDING');
      expect(await releaseEvents(entry.id)).toEqual([]);
      expect(
        await prisma.auditLog.count({
          where: { entityId: entry.id, action: 'ledger.earning_released' },
        }),
      ).toBe(0);
      await confirm(entry.bookingId, { key }).expect(200);
      expect(await releaseEvents(entry.id)).toHaveLength(1);
    });

    // AC4: HELD thắng cả nút hài lòng và timer; chỉ resolved sau hạn mới giải ngân.
    it('holds a disputed earning past its deadline and releases it on resolution', async () => {
      const event = await payBooking();
      const entry = await recordPayment(event);
      const disputeId = randomUUID();
      const opened = await disputeEvent('dispute.opened', entry.bookingId, disputeId);
      await deliver(opened);
      expect((await findEntry(event.aggregateId)).status).toBe('HELD');
      const { body } = await confirm(entry.bookingId).expect(409);
      expect(body.code).toBe('EARNING_HELD');
      await makeDue(entry.id);
      await worker.get(EarningReleaseProcessor).process(await findJob(entry.id));
      expect((await findEntry(event.aggregateId)).status).toBe('HELD');
      expect(await releaseEvents(entry.id)).toEqual([]);
      const resolved = await disputeEvent('dispute.resolved', entry.bookingId, disputeId);
      await deliver(resolved);
      expect((await findEntry(event.aggregateId)).status).toBe('AVAILABLE');
      expect(await releaseEvents(entry.id)).toHaveLength(1);
    });

    // AC4: khiếu nại có thể đến trước bút toán; mở lại sự kiện cũ không được khôi phục lệnh giữ đã kết thúc.
    it('returns to pending before the deadline only after all disputes resolve', async () => {
      const event = await payBooking();
      const { bookingId } = paymentSucceededSchema.parse(event.payload);
      const first = randomUUID();
      const second = randomUUID();
      const opened = await disputeEvent('dispute.opened', bookingId, first);
      await disputeEvent('dispute.opened', bookingId, second);
      const entry = await recordPayment(event);
      expect(entry.status).toBe('HELD');
      await disputeEvent('dispute.resolved', bookingId, first);
      expect((await findEntry(event.aggregateId)).status).toBe('HELD');
      await disputeEvent('dispute.resolved', bookingId, second);
      await deliver(opened);
      expect((await findEntry(event.aggregateId)).status).toBe('PENDING');
      expect(await releaseEvents(entry.id)).toEqual([]);
      await makeDue(entry.id);
      await worker.get(EarningReleaseProcessor).process(await findJob(entry.id));
      expect((await findEntry(event.aggregateId)).status).toBe('AVAILABLE');
    });

    it('appends refund recoveries before and after releasing the original earning', async () => {
      const admin = await seedActor('ADMIN');
      const event = await payBooking();
      const original = await recordPayment(event);
      const { amount: paid } = paymentSucceededSchema.parse(event.payload);
      const disputeId = randomUUID();
      await disputeEvent('dispute.opened', original.bookingId, disputeId);
      const mockRefund = jest
        .spyOn(app.get(MockVnpayProvider), 'refund')
        .mockResolvedValue('accepted');
      const refund = (amount: number) =>
        request(http)
          .post(`${PAYMENTS_PATH}/refunds`)
          .set('Authorization', `Bearer ${admin.token}`)
          .set('Idempotency-Key', randomUUID())
          .send({ bookingId: original.bookingId, amount, reason: 'Service complaint' })
          .expect(201);

      try {
        await refund(paid / 2);
        const entries = () =>
          prisma.technicianLedgerEntry.findMany({ where: { paymentId: event.aggregateId } });
        expect(await entries()).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ kind: 'EARNING', status: 'HELD', amount: EXPECTED_EARNING }),
            expect.objectContaining({
              kind: 'REFUND_RECOVERY',
              status: 'HELD',
              amount: -EXPECTED_EARNING / 2,
            }),
          ]),
        );
        await disputeEvent('dispute.resolved', original.bookingId, disputeId);
        await confirm(original.bookingId).expect(200);
        expect(await releaseEvents(original.id)).toMatchObject([
          { payload: { amount: EXPECTED_EARNING / 2 } },
        ]);

        await refund(paid / 2);
        const final = await entries();
        expect(final).toHaveLength(3);
        expect(final.every(({ status }) => status === 'AVAILABLE')).toBe(true);
        expect(final.find(({ id }) => id === original.id)?.amount).toBe(EXPECTED_EARNING);
        expect(final.reduce((sum, { amount }) => sum + amount, 0)).toBe(0);
      } finally {
        mockRefund.mockRestore();
      }
    });

    it('credits a paid cancellation fee once and ignores the assessed fee', async () => {
      const booking = await seedBooking('CANCELLED', 'UNPAID', technicianId);
      const paid = paymentSucceededSchema.parse((await payBooking()).payload);
      const payload = {
        paymentId: paid.paymentId,
        bookingId: booking.id,
        technicianId,
        amount: 30_003,
        technicianShare: 24_002,
        paidAt: paid.paidAt,
      };
      const where = { bookingId: booking.id };
      await deliver({ type: 'booking.cancellation_fee_assessed', payload });
      expect(await prisma.technicianLedgerEntry.count({ where })).toBe(0);

      const type = 'payment.cancellation_fee_confirmed';
      await expect(
        deliver({ type, payload: { ...payload, technicianId: randomUUID() } }),
      ).rejects.toThrow();
      await expect(
        deliver({ type, payload: { ...payload, technicianShare: 1 } }),
      ).rejects.toThrow();
      await expect(
        deliver({ type, payload: { ...payload, bookingId: paid.bookingId } }),
      ).rejects.toThrow();
      expect(await prisma.technicianLedgerEntry.count({ where })).toBe(0);

      await prisma.$transaction((tx) =>
        app.get(OutboxService).enqueue(tx, {
          type,
          aggregateType: 'payment',
          aggregateId: paid.paymentId,
          payload,
        }),
      );
      const confirmed = await prisma.outboxEvent.findFirstOrThrow({
        where: { type, aggregateId: paid.paymentId },
      });
      await Promise.all([deliver(confirmed), deliver(confirmed)]);
      const entries = await prisma.technicianLedgerEntry.findMany({ where });
      expect(entries).toMatchObject([
        {
          kind: 'CANCELLATION_FEE',
          paymentId: paid.paymentId,
          technicianId,
          status: 'AVAILABLE',
          amount: 24_002,
          releasedAt: new Date(paid.paidAt),
        },
      ]);
      expect(
        await prisma.auditLog.count({
          where: { entityId: entries[0].id, action: 'ledger.earning_recorded' },
        }),
      ).toBe(1);
    });

    it('pays only the positive available balance once and carries a later refund as debt', async () => {
      const technician = await seedTechnician();
      const debtor = await seedTechnician();
      const admin = await seedActor('ADMIN');
      const settled = await recordPayment(await payBooking(technician.id));
      const pending = await recordPayment(await payBooking(technician.id));
      const held = await recordPayment(await payBooking(technician.id));
      await disputeEvent('dispute.opened', held.bookingId, randomUUID());
      await confirm(settled.bookingId).expect(200);

      const path = PAYMENTS_PATH + '/payouts';
      const list = () =>
        request(http)
          .get(path)
          .set('Authorization', 'Bearer ' + admin.token);
      const mark = (
        technicianId: string,
        body: Record<string, unknown>,
        {
          token = admin.token,
          key = randomUUID(),
        }: { token?: string | null; key?: string | null } = {},
      ) => {
        const call = request(http)
          .post(path + '/' + technicianId + '/transferred')
          .send(body);
        if (token) call.set('Authorization', 'Bearer ' + token);
        if (key) call.set('Idempotency-Key', key);
        return call;
      };
      const snapshot = async () => {
        const { body } = await list().expect(200);
        return body as WeeklyPayouts;
      };
      const markBody = ({ weekStart, eligible }: WeeklyPayouts) => {
        const candidate = eligible.find(({ technicianId }) => technicianId === technician.id);
        if (!candidate) throw new Error('Missing technician from weekly payout list');
        return { weekStart, balanceRevision: candidate.balanceRevision };
      };
      const stale = markBody(await snapshot());

      for (const actor of [technician, debtor]) {
        const { id: bookingId } = await seedBooking('WORK_DONE', 'UNPAID', actor.id);
        await postCash('collected', { bookingId }, { token: actor.token }).expect(201);
        await postCash('confirm', { bookingId, paid: true }).expect(200);
      }

      await request(http).get(path).expect(401);
      await request(http)
        .get(path)
        .set('Authorization', 'Bearer ' + technician.token)
        .expect(403);
      await mark(technician.id, stale, { token: null }).expect(401);
      await mark(technician.id, stale, { token: ownerToken }).expect(403);
      await mark(technician.id, stale, { key: null }).expect(400);
      await mark(technician.id, { ...stale, amount: 1 }).expect(400);
      await mark(technician.id, stale)
        .expect(409)
        .expect(({ body }) => {
          expect(body.code).toBe('CONFLICT');
        });

      const available = 2 * EXPECTED_EARNING - TOTAL;
      const fresh = await snapshot();
      expect(fresh.eligible).toContainEqual(
        expect.objectContaining({
          technicianId: technician.id,
          amount: available,
        }),
      );
      expect(fresh.eligible.map(({ technicianId }) => technicianId)).not.toContain(debtor.id);
      const input = markBody(fresh);
      await mark(debtor.id, input).expect(409);
      await mark(randomUUID(), input).expect(409);
      await mark(technician.id, { ...input, weekStart: '2000-01-03' }).expect(409);

      const key = randomUUID();
      const failure = jest
        .spyOn(app.get(OutboxService), 'enqueue')
        .mockRejectedValueOnce(new Error('outbox unavailable'));
      try {
        await mark(technician.id, input, { key }).expect(500);
      } finally {
        failure.mockRestore();
      }
      const payoutWhere = { technicianId: technician.id, kind: 'PAYOUT' } as const;
      expect(await prisma.technicianLedgerEntry.count({ where: payoutWhere })).toBe(0);

      const [first, duplicate] = await Promise.all([
        mark(technician.id, input, { key }).expect(201),
        mark(technician.id, input).expect(201),
      ]);
      expect(duplicate.body).toEqual(first.body);
      expect((await mark(technician.id, input, { key }).expect(201)).body).toEqual(first.body);
      expect(first.body).toMatchObject({
        technicianId: technician.id,
        amount: available,
        weekStart: input.weekStart,
      });
      expect(await prisma.technicianLedgerEntry.findMany({ where: payoutWhere })).toMatchObject([
        { id: first.body.entryId, bookingId: null, status: 'AVAILABLE', amount: -available },
      ]);
      expect(
        await prisma.auditLog.findMany({
          where: { entityId: first.body.entryId, action: 'ledger.payout_transferred' },
        }),
      ).toMatchObject([{ actorId: admin.id, actorRole: 'ADMIN', metadata: first.body }]);
      expect(
        await prisma.outboxEvent.findMany({
          where: { aggregateId: first.body.entryId, type: 'ledger.payout_transferred' },
        }),
      ).toMatchObject([{ payload: first.body }]);
      expect((await getMine(technician.token).expect(200)).body.totals).toEqual({
        available: 0,
        pending: EXPECTED_EARNING,
        held: EXPECTED_EARNING,
      });

      const provider = jest
        .spyOn(app.get(MockVnpayProvider), 'refund')
        .mockResolvedValue('accepted');
      try {
        await request(http)
          .post(PAYMENTS_PATH + '/refunds')
          .set('Authorization', 'Bearer ' + admin.token)
          .set('Idempotency-Key', randomUUID())
          .send({
            bookingId: settled.bookingId,
            amount: TOTAL - DISCOUNT,
            reason: 'Service complaint after payout',
          })
          .expect(201);
      } finally {
        provider.mockRestore();
      }
      const { body } = await getMine(technician.token).expect(200);
      expect(body.totals).toEqual({
        available: -EXPECTED_EARNING,
        pending: EXPECTED_EARNING,
        held: EXPECTED_EARNING,
      });
      expect(body.entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: settled.id,
            amount: EXPECTED_EARNING,
            status: 'AVAILABLE',
          }),
          expect.objectContaining({ id: pending.id, status: 'PENDING' }),
          expect.objectContaining({ id: held.id, status: 'HELD' }),
          expect.objectContaining({ kind: 'REFUND_RECOVERY', amount: -EXPECTED_EARNING }),
        ]),
      );
      const after = await snapshot();
      expect(after.eligible.map(({ technicianId }) => technicianId)).not.toContain(technician.id);
      expect(after.transferred).toContainEqual(first.body);
    });

    // AC5: tổng theo từng trạng thái và dòng gần đây chỉ lấy từ sổ của KTV đang đăng nhập.
    it('returns only the signed-in technician’s earnings and forbids customers', async () => {
      const technician = await seedTechnician();
      const pending = await recordPayment(await payBooking(technician.id));
      const held = await recordPayment(await payBooking(technician.id));
      const available = await recordPayment(await payBooking(technician.id));
      const other = await recordPayment(await payBooking());
      await disputeEvent('dispute.opened', held.bookingId, randomUUID());
      await confirm(available.bookingId).expect(200);
      await getMine(ownerToken).expect(403);
      const { body } = await getMine(technician.token).expect(200);
      const summary = body as MyEarnings;
      expect(summary.income.totals).toEqual({ day: 480000, week: 480000, month: 480000 });
      expect(summary.income.jobs.map((job) => job.id)).toEqual([available.id, held.id, pending.id]);
      expect(summary.income.jobs[0]).toMatchObject({
        price: 200000,
        commission: 40000,
        net: 160000,
        cashDebt: null,
      });
      expect(summary.totals).toEqual({
        pending: EXPECTED_EARNING,
        available: EXPECTED_EARNING,
        held: EXPECTED_EARNING,
      });
      expect(summary.entries).toMatchObject([
        { id: available.id, status: 'AVAILABLE' },
        { id: held.id, status: 'HELD' },
        { id: pending.id, status: 'PENDING' },
      ]);
      expect(summary.entries.map(({ id }) => id)).not.toContain(other.id);
    });
  });

  describe('cash payments (HC-105)', () => {
    const seedCashBooking = (status?: BookingStatus, paymentStatus?: BookingPaymentStatus) =>
      seedBooking(status, paymentStatus, technicianId);

    const collect = async (bookingId: string): Promise<CashPaymentResponse> =>
      (await postCash('collected', { bookingId }).expect(201)).body as CashPaymentResponse;
    const confirm = (bookingId: string, paid: boolean) =>
      postCash('confirm', { bookingId, paid }).expect(200);

    const getCollection = (bookingId: string, token = technicianToken) =>
      request(http)
        .get(`${PAYMENTS_PATH}/bookings/${bookingId}/collection`)
        .auth(token, { type: 'bearer' });

    // AC3/AC7: chỉ KTV được gán thấy T sau giảm giá; 404 tránh lộ lịch có tồn tại hay không.
    it('returns the saved booking total and guards access to collection', async () => {
      const { id: bookingId, total } = await seedBooking(
        'WORK_DONE',
        'UNPAID',
        technicianId,
        25_000,
      );
      const ready = await getCollection(bookingId).expect(200);
      expect(technicianCollectionSchema.parse(ready.body)).toEqual({
        bookingId,
        total,
        state: 'READY',
        method: null,
        expiresAt: null,
        paidAt: null,
      });
      await getCollection(bookingId, ownerToken).expect(403);
      const unrelated = await getCollection(bookingId, otherTechnicianToken).expect(404);
      const missing = await getCollection(randomUUID()).expect(404);
      expect(unrelated.body).toMatchObject({ code: 'NOT_FOUND', message: missing.body.message });
      await getCollection('bad-id').expect(400);
      expect(await collect(bookingId)).toMatchObject({ amount: total });
    });

    // HC-105/PAY-3: lịch chưa xong, đã hủy và đã báo nợ đều không mở khoản tiền mặt.
    it('reports NOT_READY and DEBT_REPORTED', async () => {
      for (const status of ['IN_PROGRESS', 'CANCELLED'] as const) {
        const booking = await seedCashBooking(status);
        expect((await getCollection(booking.id).expect(200)).body.state).toBe('NOT_READY');
      }

      const { id: bookingId } = await seedCashBooking();
      await prisma.customerDebt.create({
        data: {
          bookingId,
          customerId: ownerId,
          technicianId,
          kind: 'UNPAID_SERVICE',
          amount: TOTAL,
        },
      });
      expect((await getCollection(bookingId).expect(200)).body.state).toBe('DEBT_REPORTED');
      await postCash('collected', { bookingId }).expect(409);
    });

    // PAY-6: phản hồi của khách quyết định khoản đã trả hay cần chuyển sang khiếu nại.
    it.each([true, false])('reflects the customer confirmation paid=%s', async (paid) => {
      const { id: bookingId } = await seedCashBooking();
      await collect(bookingId);
      const confirmation = await confirm(bookingId, paid);
      expect((await getCollection(bookingId).expect(200)).body).toEqual({
        bookingId,
        total: TOTAL,
        state: paid ? 'PAID' : 'CASH_DISPUTED',
        method: 'CASH',
        expiresAt: null,
        paidAt: confirmation.body.paidAt,
      });
    });

    it('issues one cash refund voucher and records one recovery across retries', async () => {
      const admin = await seedActor('ADMIN');
      const { id: bookingId } = await seedCashBooking();
      const { paymentId } = await collect(bookingId);
      await confirm(bookingId, true);
      const refund = (token: string, key: string, amount: number) =>
        request(http)
          .post(PAYMENTS_PATH + '/refunds')
          .set('Authorization', 'Bearer ' + token)
          .set('Idempotency-Key', key)
          .send({ bookingId, amount, reason: 'Service complaint' });

      await refund(ownerToken, randomUUID(), TOTAL).expect(403);
      const key = randomUUID();
      const first = await refund(admin.token, key, TOTAL).expect(201);
      expect(first.body).toMatchObject({ paymentId, destination: 'VOUCHER', amount: TOTAL });
      expect(first.body.voucherCode).toEqual(expect.any(String));
      const replay = await refund(admin.token, key, TOTAL).expect(201);
      expect(replay.body).toEqual(first.body);
      await refund(admin.token, randomUUID(), 1).expect(409);
      expect(await prisma.refund.count({ where: { paymentId } })).toBe(1);
      const entries = await prisma.technicianLedgerEntry.findMany({ where: { paymentId } });
      expect(entries).toHaveLength(2);
      expect(entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'CASH_SETTLEMENT', amount: 160_000 - TOTAL }),
          expect.objectContaining({ kind: 'REFUND_RECOVERY', amount: -160_000 }),
        ]),
      );
      expect(entries.reduce((sum, { amount }) => sum + amount, 0)).toBe(-TOTAL);
    });

    // AC1: role, phân công, body strict, key và trạng thái phải hợp lệ trước khi tạo giao dịch.
    it('requires the assigned technician, idempotency key, strict body and a payable booking', async () => {
      const { id: bookingId } = await seedCashBooking();
      await postCash('collected', { bookingId }, { token: null }).expect(401);
      await postCash('collected', { bookingId }, { token: ownerToken }).expect(403);
      await postCash('collected', { bookingId }, { token: otherTechnicianToken }).expect(404);
      await postCash('collected', { bookingId: randomUUID() }).expect(404);
      const noKey = await postCash('collected', { bookingId }, { key: null }).expect(400);
      expect(noKey.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
      const amount = await postCash('collected', { bookingId, amount: 1 }).expect(400);
      expect(amount.body.code).toBe('VALIDATION_FAILED');
      for (const booking of [
        await seedCashBooking('IN_PROGRESS'),
        await seedCashBooking('WORK_DONE', 'PAID'),
      ]) {
        const response = await postCash('collected', { bookingId: booking.id }).expect(409);
        expect(response.body.code).toBe('PAYMENT_NOT_ALLOWED');
        expect(await prisma.payment.count({ where: { bookingId: booking.id } })).toBe(0);
      }
      expect(await prisma.payment.count({ where: { bookingId } })).toBe(0);
    });

    // AC2: hai key song song cùng thấy một khoản tiền chờ. Một mình KTV không thể kết thúc lịch.
    it('stores the server amount once and keeps WORK_DONE after concurrent collection', async () => {
      const booking = await seedCashBooking();
      const [first, second] = await Promise.all([collect(booking.id), collect(booking.id)]);
      expect(first).toEqual(second);
      // AC4: đọc lại sau hai key mới vẫn thấy cùng khoản đang chờ và cùng hạn xác nhận.
      expect((await getCollection(booking.id).expect(200)).body).toEqual({
        bookingId: booking.id,
        total: TOTAL,
        state: 'CASH_PENDING',
        method: 'CASH',
        expiresAt: first.expiresAt,
        paidAt: null,
      });
      const payment = await prisma.payment.findUniqueOrThrow({ where: { id: first.paymentId } });
      expect(payment).toMatchObject({
        method: 'CASH',
        provider: 'cash',
        amount: TOTAL,
        status: 'PENDING',
      });
      expect(payment.expiresAt.getTime() - payment.createdAt.getTime()).toBe(CASH_AUTO_CONFIRM_MS);
      expect(await prisma.booking.findUnique({ where: { id: booking.id } })).toMatchObject({
        status: 'WORK_DONE',
        paymentStatus: 'UNPAID',
        version: 0,
      });
      expect(await prisma.payment.count({ where: { bookingId: booking.id } })).toBe(1);
      expect(await prisma.auditLog.findMany({ where: { entityId: payment.id } })).toMatchObject([
        { action: 'payment.cash_collected', actorId: technicianId, actorRole: 'TECHNICIAN' },
      ]);
      expect(
        await prisma.outboxEvent.findMany({ where: { aggregateId: payment.id } }),
      ).toMatchObject([
        {
          type: 'payment.cash_collected',
          payload: {
            paymentId: payment.id,
            bookingId: booking.id,
            customerId: ownerId,
            amount: TOTAL,
            autoConfirmAt: first.expiresAt,
          },
        },
      ]);
      const read = await get(payment.id).expect(200);
      expect(read.body).toEqual({
        bookingId: booking.id,
        status: 'PENDING',
        amount: TOTAL,
        paidAt: null,
        expiresAt: first.expiresAt,
      });
      await get(payment.id, otherToken).expect(404);
    });

    // Một booking chỉ dùng một phương thức đang chờ, kể cả khi hai request cạnh tranh dưới khóa.
    it('rejects the other payment method while an attempt is active', async () => {
      const { id: bookingId } = await seedCashBooking();
      const [checkout, cash] = await Promise.all([
        post(bookingId),
        postCash('collected', { bookingId }),
      ]);
      expect([checkout.status, cash.status].sort()).toEqual([201, 409]);
      expect((checkout.status === 409 ? checkout : cash).body.code).toBe('PAYMENT_NOT_ALLOWED');
      expect(await prisma.payment.count({ where: { bookingId } })).toBe(1);

      const gatewayFirst = await seedCashBooking();
      const payment = await create(gatewayFirst.id);
      // AC7: cổng còn hạn ngăn báo thu; cổng đã qua hạn cho thu ngay dù job chưa chạy.
      expect((await getCollection(gatewayFirst.id).expect(200)).body).toEqual({
        bookingId: gatewayFirst.id,
        total: TOTAL,
        state: 'GATEWAY_PENDING',
        method: 'GATEWAY',
        expiresAt: payment.expiresAt,
        paidAt: null,
      });
      const blocked = await postCash('collected', { bookingId: gatewayFirst.id }).expect(409);
      expect(blocked.body.code).toBe('PAYMENT_NOT_ALLOWED');
      await prisma.payment.update({
        where: { id: payment.paymentId },
        data: { expiresAt: new Date() },
      });
      expect((await getCollection(gatewayFirst.id).expect(200)).body.state).toBe('READY');
      await collect(gatewayFirst.id);
      await post(gatewayFirst.id).expect(409);
    });

    // AC3: không ai xác nhận thay chính chủ. Câu trả lời chỉ được nhận sau khi KTV báo đã thu.
    it('rejects unauthorized confirmation, invalid input and confirmation before collection', async () => {
      const { id: bookingId } = await seedCashBooking();
      const body = { bookingId, paid: true };
      const missing = await postCash('confirm', body).expect(409);
      expect(missing.body.code).toBe('PAYMENT_NOT_ALLOWED');
      await collect(bookingId);
      await postCash('confirm', body, { token: null }).expect(401);
      await postCash('confirm', body, { token: technicianToken }).expect(403);
      await postCash('confirm', body, { token: otherToken }).expect(404);
      const noKey = await postCash('confirm', body, { key: null }).expect(400);
      expect(noKey.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
      for (const invalidBody of [
        { ...body, amount: 1 },
        { ...body, paid: 'true' },
      ]) {
        const invalid = await postCash('confirm', invalidBody).expect(400);
        expect(invalid.body.code).toBe('VALIDATION_FAILED');
      }
      expect(await prisma.payment.findFirst({ where: { bookingId } })).toMatchObject({
        status: 'PENDING',
      });
    });

    // [QUAN TRỌNG] AC3: hai xác nhận đồng thời và bấm lại chỉ tạo một sự kiện cho HC-77.
    it('completes and marks the booking paid once across concurrent and repeated confirmations', async () => {
      const { id: bookingId } = await seedCashBooking();
      const { paymentId } = await collect(bookingId);
      const [first, second] = await Promise.all([
        confirm(bookingId, true),
        confirm(bookingId, true),
      ]);
      expect(first.body).toEqual(second.body);
      expect((await confirm(bookingId, false)).body).toEqual(first.body);
      const saved = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
      expect(saved).toMatchObject({ status: 'SUCCEEDED', paidAt: expect.any(Date) });
      expect(first.body).toMatchObject({
        paymentId,
        status: 'SUCCEEDED',
        paidAt: saved.paidAt?.toISOString(),
      });
      expect(await prisma.booking.findUnique({ where: { id: bookingId } })).toMatchObject({
        status: 'COMPLETED',
        paymentStatus: 'PAID',
        version: 1,
      });
      expect(await prisma.bookingStatusHistory.findMany({ where: { bookingId } })).toMatchObject([
        { from: 'WORK_DONE', to: 'COMPLETED', actorRole: 'SYSTEM' },
      ]);
      const where = { entityId: paymentId, action: 'payment.cash_confirmed' };
      expect(await prisma.auditLog.findMany({ where })).toMatchObject([
        { actorId: ownerId, actorRole: 'CUSTOMER' },
      ]);
      expect(
        await prisma.auditLog.count({
          where: { entityId: bookingId, action: 'booking.status_changed' },
        }),
      ).toBe(1);
      expect(
        await prisma.outboxEvent.findMany({
          where: { aggregateId: paymentId, type: 'payment.cash_confirmed' },
        }),
      ).toMatchObject([
        {
          payload: {
            paymentId,
            bookingId,
            technicianId,
            amount: TOTAL,
            paidAt: saved.paidAt?.toISOString(),
          },
        },
      ]);
    });

    // AC4: phủ nhận giữ lịch WORK_DONE và phát đúng một yêu cầu giao HC-63.
    it('records one cash dispute across repeated answers and blocks another cash collection', async () => {
      const { id: bookingId } = await seedCashBooking();
      const { paymentId } = await collect(bookingId);
      const first = await confirm(bookingId, false);
      expect(first.body).toMatchObject({ paymentId, status: 'FAILED', paidAt: null });
      expect((await confirm(bookingId, true)).body).toEqual(first.body);
      await postCash('collected', { bookingId }).expect(409);
      expect(await prisma.booking.findUnique({ where: { id: bookingId } })).toMatchObject({
        status: 'WORK_DONE',
        paymentStatus: 'UNPAID',
        version: 0,
      });
      expect(await prisma.bookingStatusHistory.count({ where: { bookingId } })).toBe(0);
      expect(
        await prisma.auditLog.findMany({
          where: { entityId: paymentId, action: 'payment.cash_disputed' },
        }),
      ).toMatchObject([{ actorId: ownerId, actorRole: 'CUSTOMER' }]);
      expect(
        await prisma.outboxEvent.findMany({
          where: { aggregateId: paymentId, type: { not: 'payment.cash_collected' } },
        }),
      ).toMatchObject([
        {
          type: 'payment.cash_disputed',
          payload: { paymentId, bookingId, customerId: ownerId, technicianId },
        },
      ]);
    });

    // AC3: lỗi Outbox sau khi đã ghi booking phải rollback cả khoản thu, lịch sử và audit.
    it('rolls back confirmation on outbox failure and allows retrying with the same key', async () => {
      const { id: bookingId } = await seedCashBooking();
      const { paymentId } = await collect(bookingId);
      const outbox = app.get(OutboxService);
      const enqueue = outbox.enqueue.bind(outbox);
      const failure = jest.spyOn(outbox, 'enqueue').mockImplementation((tx, event) => {
        if (event.type === 'payment.cash_confirmed')
          return Promise.reject(new Error('outbox unavailable'));
        return enqueue(tx, event);
      });
      const body = { bookingId, paid: true };
      const key = randomUUID();
      try {
        await postCash('confirm', body, { key }).expect(500);
      } finally {
        failure.mockRestore();
      }
      expect((await get(paymentId).expect(200)).body).toMatchObject({
        status: 'PENDING',
        paidAt: null,
      });
      expect(await prisma.booking.findUnique({ where: { id: bookingId } })).toMatchObject({
        status: 'WORK_DONE',
        paymentStatus: 'UNPAID',
        version: 0,
      });
      expect(await prisma.bookingStatusHistory.count({ where: { bookingId } })).toBe(0);
      expect(await prisma.technicianLedgerEntry.count({ where: { paymentId } })).toBe(0);
      expect(
        await prisma.auditLog.count({
          where: {
            entityId: { in: [bookingId, paymentId] },
            action: { not: 'payment.cash_collected' },
          },
        }),
      ).toBe(0);
      expect(
        await prisma.outboxEvent.count({
          where: {
            aggregateId: { in: [bookingId, paymentId] },
            type: { not: 'payment.cash_collected' },
          },
        }),
      ).toBe(0);
      await postCash('confirm', body, { key }).expect(200);
    });

    describe('auto-confirm worker', () => {
      let worker: TestingModule;
      let queue: Queue;

      beforeAll(async () => {
        // Giữ listener và queue thật; gọi processor trực tiếp để kiểm các mốc giờ xác định.
        worker = await Test.createTestingModule({ imports: [CoreModule, PaymentsWorkerModule] })
          .overrideProvider(WorkerHost)
          .useValue({})
          .compile();
        await worker.init();
        queue = worker.get<Queue>(getQueueToken(CASH_AUTO_CONFIRM.queueName));
      });

      afterAll(async () => {
        await worker?.close();
      });

      const withCashJob = async (paymentId: string, run: (job: Job) => Promise<void>) => {
        const event = await prisma.outboxEvent.findFirstOrThrow({
          where: { aggregateId: paymentId, type: 'payment.cash_collected' },
        });
        const jobId = jobIdOf(CASH_AUTO_CONFIRM.name, paymentId);
        try {
          const events = worker.get(EventEmitter2);
          await events.emitAsync(event.type, event.payload);
          await events.emitAsync(event.type, event.payload);
          const job = await queue.getJob(jobId);
          if (!job) throw new Error('Không tìm thấy job xác nhận tiền mặt');
          await run(job);
        } finally {
          await queue.remove(jobId);
        }
      };

      // AC5: relay gửi lặp giữ một job, trước hạn không chốt và đến hạn chỉ SYSTEM xác nhận một lần.
      it('auto-confirms a pending cash payment once after its absolute deadline', async () => {
        const { id: bookingId } = await seedCashBooking();
        const payment = await collect(bookingId);
        await withCashJob(payment.paymentId, async (job) => {
          expect(await job.getState()).toBe('delayed');
          expect(Math.abs(job.timestamp + job.delay - Date.parse(payment.expiresAt))).toBeLessThan(
            1000,
          );
          const processor = worker.get(CashAutoConfirmProcessor);
          await processor.process(job);
          expect((await get(payment.paymentId).expect(200)).body.status).toBe('PENDING');
          await prisma.payment.update({
            where: { id: payment.paymentId },
            data: { expiresAt: new Date() },
          });
          await Promise.all([processor.process(job), processor.process(job)]);
          const confirmed = await prisma.outboxEvent.findFirstOrThrow({
            where: { aggregateId: payment.paymentId, type: 'payment.cash_confirmed' },
          });
          await worker.get(EventEmitter2).emitAsync(confirmed.type, confirmed.payload);
          expect(
            await prisma.technicianLedgerEntry.findMany({
              where: { paymentId: payment.paymentId },
            }),
          ).toMatchObject([
            { kind: 'CASH_SETTLEMENT', amount: 160_000 - TOTAL, status: 'AVAILABLE' },
          ]);
          expect((await confirm(bookingId, false)).body.status).toBe('SUCCEEDED');
          expect(await prisma.booking.findUnique({ where: { id: bookingId } })).toMatchObject({
            status: 'COMPLETED',
            paymentStatus: 'PAID',
            version: 1,
          });
          expect(
            await prisma.auditLog.findMany({
              where: { entityId: payment.paymentId, action: 'payment.cash_confirmed' },
            }),
          ).toMatchObject([
            { actorId: null, actorRole: null, metadata: { reason: 'AUTO_CONFIRM_TIMEOUT' } },
          ]);
          expect(
            await prisma.outboxEvent.count({
              where: { aggregateId: payment.paymentId, type: 'payment.cash_confirmed' },
            }),
          ).toBe(1);
        });
      });

      // AC5: job đến hạn không thay câu trả lời đã commit của khách dù là đồng ý hay phủ nhận.
      it.each([
        [true, 'SUCCEEDED'],
        [false, 'FAILED'],
      ] as const)('leaves the recorded answer %s in state %s', async (paid, status) => {
        const { id: bookingId } = await seedCashBooking();
        const { paymentId } = await collect(bookingId);
        await confirm(bookingId, paid);
        await withCashJob(paymentId, async (job) => {
          await prisma.payment.update({
            where: { id: paymentId },
            data: { expiresAt: new Date() },
          });
          await worker.get(CashAutoConfirmProcessor).process(job);
          expect((await get(paymentId).expect(200)).body.status).toBe(status);
          expect(await prisma.outboxEvent.count({ where: { aggregateId: paymentId } })).toBe(2);
          expect(await prisma.auditLog.count({ where: { entityId: paymentId } })).toBe(2);
        });
      });

      // AC5: thử cả job hết hạn và IPN ký đúng khi dữ liệu cũ có hình dạng tham chiếu cổng.
      it('isolates cash from gateway callbacks and expiry even with a gateway-shaped reference', async () => {
        const { id: bookingId } = await seedCashBooking();
        const { paymentId } = await collect(bookingId);
        const gateway = await create((await seedBooking()).id);
        const txnRef = randomUUID().replaceAll('-', '').slice(0, 24);
        await prisma.payment.update({
          where: { id: paymentId },
          data: { txnRef, provider: 'mock-vnpay', expiresAt: new Date() },
        });
        const response = await ipn(callbackFor(gateway.paymentUrl, { vnp_TxnRef: txnRef }));
        expect(response.body.RspCode).toBe('01');
        const expiryQueue = worker.get<Queue>(getQueueToken(PAYMENT_EXPIRY.queueName));
        const expiryJobId = jobIdOf(PAYMENT_EXPIRY.name, paymentId);
        const job = await expiryQueue.add(
          PAYMENT_EXPIRY.name,
          { paymentId },
          { jobId: expiryJobId },
        );
        try {
          await worker.get(PaymentExpiryProcessor).process(job);
          expect((await get(paymentId).expect(200)).body.status).toBe('PENDING');
          expect(
            await prisma.auditLog.count({
              where: { entityId: paymentId, action: 'payment.expired' },
            }),
          ).toBe(0);
          expect(await prisma.paymentEvent.count({ where: { paymentId } })).toBe(0);
        } finally {
          await expiryQueue.remove(expiryJobId);
        }
      });
    });
  });
});
