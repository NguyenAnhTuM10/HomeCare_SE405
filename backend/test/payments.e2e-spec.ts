/**
 * E2E HC-36/HC-105/HC-57 dùng HTTP, PostgreSQL, Outbox và job Redis.
 * Kiểm IPN, xác nhận tiền mặt và các bước giải ngân thu nhập theo ADR-0009.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import {
  // HC-130: kiểm toàn bộ phản hồi báo cáo bằng hợp đồng dùng chung.
  ErrorCode,
  financeSummarySchema,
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
import type { Queue } from 'bullmq';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppConfig } from '../src/common/config/app-config';
import { CoreModule } from '../src/common/core.module';
import { OutboxService } from '../src/common/outbox/outbox.service';
import { PrismaService } from '../src/common/prisma/prisma.service';
// HC-130: định kiểu fixture Prisma để kiểm đúng trạng thái và loại bút toán.
import type { OutboxEvent, Prisma } from '../src/generated/prisma/client';
import { getQueueToken, jobIdOf, WorkerHost } from '../src/infra/queue';
import { TokenService } from '../src/modules/identity';
import { PaymentsWorkerModule, RefundService } from '../src/modules/payments';
import { EarningService } from '../src/modules/payments/service/earning.service';
import { EARNING_RELEASE } from '../src/modules/payments/processor/earning-release.job';
import { EarningReleaseProcessor } from '../src/modules/payments/processor/earning-release.processor';
import { PAYMENT_EXPIRY } from '../src/modules/payments/processor/payment-expiry.job';
import { MockVnpayProvider } from '../src/modules/payments/provider/mock-vnpay.provider';
import { PaymentExpiryProcessor } from '../src/modules/payments/processor/payment-expiry.processor';
import { GatewayRefundRejectedError } from '../src/modules/payments/provider/payment-provider';

const PAYMENTS_PATH = '/api/v1/payments';
const TOTAL = 215_000;
const EXPIRY_MS = 15 * 60_000;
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

  // HC-130: dùng khoảng lịch sử cố định để các giao dịch của những bộ e2e khác không lọt vào kỳ.
  describe('finance summary (HC-130)', () => {
    const from = '2025-01-01T00:00:00.000Z';
    const to = '2025-02-01T00:00:00.000Z';
    let adminToken: string;

    // Token thật đi qua các guard của ứng dụng cho cả báo cáo và các ca từ chối.
    beforeAll(async () => {
      adminToken = (await seedActor('ADMIN')).token;
    });

    // Cho phép bỏ token hoặc đổi tham số để kiểm đúng mã lỗi HTTP của hợp đồng.
    const summary = (
      token: string | null = adminToken,
      query: Record<string, string | undefined> = { from, to },
    ) => {
      const call = request(http).get(`${PAYMENTS_PATH}/finance/summary`).query(query);
      if (token) call.auth(token, { type: 'bearer' });
      return call;
    };

    // Giữ cố định từng khoản để đối soát cả giao dịch trong kỳ và số dư hiện tại.
    it('reconciles every finance metric with the seeded payments and ledger', async () => {
      // E2E toàn bộ chạy tuần tự trên cùng DB. Lấy số dư nền để cô lập đóng góp của fixture.
      const baseline = financeSummarySchema.parse((await summary().expect(200)).body);
      const {
        body: { weekStart },
      } = await request(http)
        .get(`${PAYMENTS_PATH}/payouts`)
        .auth(adminToken, { type: 'bearer' })
        .expect(200);
      const [techA, techB, techC, alreadyPaid] = await Promise.all([
        seedTechnician(),
        seedTechnician(),
        seedTechnician(),
        seedTechnician(),
      ]);
      const inside = new Date('2025-01-15T00:00:00.000Z');
      const before = new Date(Date.parse(from) - 1);
      const atEnd = new Date(to);

      // Nợ đã trả gắn với lượt trả qua cổng, hai khoản OPEN vẫn nằm trong ảnh chụp hiện tại.
      const [gateway, cash, refunded, early, pending, repayment, atBoundary, openA, openB] =
        await Promise.all(Array.from({ length: 9 }, () => seedBooking()));
      const debt = await prisma.customerDebt.create({
        data: {
          customerId: ownerId,
          bookingId: repayment.id,
          kind: 'UNPAID_SERVICE',
          amount: 50_000,
          status: 'PAID',
          paidAt: inside,
        },
      });
      await prisma.customerDebt.createMany({
        data: [
          { customerId: ownerId, bookingId: openA.id, kind: 'UNPAID_SERVICE', amount: 80_000 },
          { customerId: ownerId, bookingId: openB.id, kind: 'UNPAID_SERVICE', amount: 20_000 },
        ],
      });

      // Thu tại from được tính, còn lượt trước from, tại to hoặc đang chờ bị loại.
      const refundedPayment = await prisma.payment.create({
        data: {
          bookingId: refunded.id,
          amount: 200_000,
          status: 'REFUNDED',
          paidAt: inside,
          method: 'GATEWAY',
          provider: 'mock-vnpay',
          txnRef: randomUUID(),
          expiresAt: inside,
        },
      });
      // Lấy ID giao dịch để gắn bút toán với đúng ngày thu tiền.
      const payments = await prisma.payment.createManyAndReturn({
        data: [
          { bookingId: gateway.id, amount: 500_000, paidAt: new Date(from) },
          {
            bookingId: cash.id,
            amount: 300_000,
            paidAt: inside,
            method: 'CASH' as const,
            provider: 'cash',
          },
          { bookingId: early.id, amount: 999_000, paidAt: before },
          { bookingId: pending.id, amount: 100_000, paidAt: null, status: 'PENDING' as const },
          { bookingId: repayment.id, debtId: debt.id, amount: 50_000, paidAt: inside },
          { bookingId: atBoundary.id, amount: 999_000, paidAt: atEnd },
        ].map((row): Prisma.PaymentCreateManyInput => ({
          status: 'SUCCEEDED',
          method: 'GATEWAY',
          provider: 'mock-vnpay',
          txnRef: randomUUID(),
          expiresAt: inside,
          ...row,
        })),
      });
      const paymentIdByBooking = new Map(payments.map(({ bookingId, id }) => [bookingId, id]));
      // Lấy ID khoản hoàn thành công để tạo khóa nguồn cho bút toán thu hồi.
      const succeededRefund = await prisma.refund.create({
        data: {
          paymentId: refundedPayment.id,
          amount: 200_000,
          status: 'SUCCEEDED',
          succeededAt: inside,
          reason: 'Hoàn tất',
        },
      });
      // Khoản hoàn đang chờ không được tính vào tổng đã hoàn.
      await prisma.refund.create({
        data: {
          paymentId: refundedPayment.id,
          amount: 70_000,
          status: 'PENDING',
          reason: 'Đang xử lý',
        },
      });

      // Nạp tiền nằm ngoài doanh thu. KTV đã chi tuần này vẫn có số dư dương nhưng bị loại.
      await prisma.technicianTopUp.create({
        data: {
          technicianId: techA.id,
          amount: 10_000,
          provider: 'mock-vnpay',
          status: 'SUCCEEDED',
          txnRef: randomUUID(),
          expiresAt: inside,
          paidAt: inside,
        },
      });
      await prisma.technicianLedgerEntry.createMany({
        data: (
          [
            // Khoản thu trong kỳ vẫn được tính khi bút toán đến muộn.
            {
              technicianId: techA.id,
              paymentId: paymentIdByBooking.get(gateway.id),
              kind: 'EARNING',
              amount: 400_000,
              createdAt: atEnd,
            },
            // Giao dịch trước kỳ bị loại dù bút toán được ghi trong kỳ.
            {
              technicianId: techA.id,
              paymentId: paymentIdByBooking.get(early.id),
              kind: 'EARNING',
              amount: 777_000,
              status: 'PENDING',
              createdAt: inside,
            },
            // Tiền mặt và phí hủy lấy ngày thu của giao dịch liên kết.
            {
              technicianId: techB.id,
              paymentId: paymentIdByBooking.get(cash.id),
              kind: 'CASH_SETTLEMENT',
              amount: -60_000,
              originalAmount: 240_000,
            },
            {
              technicianId: techC.id,
              paymentId: paymentIdByBooking.get(repayment.id),
              kind: 'CANCELLATION_FEE',
              amount: 40_000,
              status: 'PENDING',
            },
            // Thu hồi vẫn vào kỳ của khoản hoàn dù bút toán đến muộn.
            {
              technicianId: techA.id,
              kind: 'REFUND_RECOVERY',
              amount: -160_000,
              sourceKey: `refund.succeeded:${succeededRefund.id}`,
              createdAt: atEnd,
            },
            { technicianId: alreadyPaid.id, kind: 'TOP_UP', amount: 100_000 },
            {
              technicianId: alreadyPaid.id,
              kind: 'PAYOUT',
              amount: -80_000,
              createdAt: new Date(),
              releasedAt: new Date(),
              sourceKey: `ledger.payout_transferred:${weekStart}:${alreadyPaid.id}`,
            },
          ] satisfies Array<
            Omit<Prisma.TechnicianLedgerEntryCreateManyInput, 'availableAt' | 'sourceKey'> & {
              sourceKey?: string;
            }
          >
        ).map((row) => ({
          status: 'AVAILABLE',
          sourceKey: randomUUID(),
          createdAt: inside,
          availableAt: inside,
          ...row,
        })),
      });

      // Callback ở to và chữ ký hợp lệ không góp vào số lượt lỗi trong kỳ.
      await prisma.paymentEvent.createMany({
        data: [
          { signatureValid: false, createdAt: inside },
          { signatureValid: false, createdAt: inside },
          { signatureValid: true, createdAt: inside },
          { signatureValid: false, createdAt: atEnd },
        ].map((row) => ({ provider: 'mock-vnpay', kind: 'ipn', payload: {}, ...row })),
      });

      // Kiểm đủ trường, đơn vị VND, số khoản và mốc tạo báo cáo từ phản hồi HTTP thật.
      const startedAt = Date.now();
      const report = financeSummarySchema.parse((await summary().expect(200)).body);
      expect(report).toEqual({
        from,
        to,
        collected: { total: 1_050_000, gateway: 750_000, cash: 300_000, count: 4 },
        refunded: { total: 200_000, count: 1 },
        technicianShare: 520_000,
        platformCommission: 330_000,
        payoutsPending: {
          total: baseline.payoutsPending.total + 240_000,
          technicians: baseline.payoutsPending.technicians + 1,
        },
        technicianDebt: {
          total: baseline.technicianDebt.total + 60_000,
          technicians: baseline.technicianDebt.technicians + 1,
        },
        customerDebt: {
          total: baseline.customerDebt.total + 100_000,
          count: baseline.customerDebt.count + 2,
        },
        invalidCallbacks: 2,
        mismatched: 0,
        generatedAt: expect.any(String),
      });
      expect(Date.parse(report.generatedAt)).toBeGreaterThanOrEqual(startedAt);
      expect(Date.parse(report.generatedAt)).toBeLessThanOrEqual(Date.now());
    });

    // Hai mốc +07:00 biểu diễn cùng khoảng với UTC và được giữ nguyên trong phản hồi.
    it('accepts equivalent date bounds with timezone offsets', async () => {
      const utc = financeSummarySchema.parse((await summary().expect(200)).body);
      const offsets = { from: '2025-01-01T07:00:00+07:00', to: '2025-02-01T07:00:00+07:00' };
      const response = await summary(adminToken, offsets).expect(200);
      expect(financeSummarySchema.parse(response.body)).toMatchObject({
        ...offsets,
        collected: utc.collected,
        refunded: utc.refunded,
      });
    });

    // Kiểm vai trò và thiếu xác thực bằng mã lỗi ổn định của API.
    it('allows only admins', async () => {
      expect((await summary(ownerToken).expect(403)).body.code).toBe(ErrorCode.FORBIDDEN);
      expect((await summary(technicianToken).expect(403)).body.code).toBe(ErrorCode.FORBIDDEN);
      expect((await summary(null).expect(401)).body.code).toBe(ErrorCode.UNAUTHENTICATED);
    });

    // Mốc đủ đúng 366 ngày vẫn hợp lệ theo giới hạn của báo cáo.
    it('accepts a range of exactly 366 days', async () => {
      const limit = '2026-01-02T00:00:00.000Z';
      const response = await summary(adminToken, { from, to: limit }).expect(200);
      expect(financeSummarySchema.parse(response.body).to).toBe(limit);
    });

    // DTO strict từ chối cả khoảng sai và trường dư trước khi đọc DB.
    it.each([
      { from: to, to: from },
      { from, to: from },
      { from },
      { from, to: '2026-01-02T00:00:00.001Z' },
      { from, to, extra: 'unexpected' },
    ])('rejects an invalid query (%j)', async (query) => {
      const response = await summary(adminToken, query).expect(400);
      expect(response.body.code).toBe(ErrorCode.VALIDATION_FAILED);
    });
  });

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
  it('takes payment before the work is done but refuses a booking already PAID or closed', async () => {
    // Trả trước: giá đã chốt lúc đặt nên đang làm cũng trả được.
    expect(await create((await seedBooking('IN_PROGRESS')).id)).toMatchObject({ amount: TOTAL });
    const paid = await seedBooking('WORK_DONE', 'PAID');
    const cancelled = await seedBooking('CANCELLED');
    for (const { id } of [paid, cancelled]) {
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

  // HC-127: nhận xử lý trước khi chuyển khoản để khóa đường hoàn qua cổng.
  describe('manual refund confirmation', () => {
    const stuckRefund = async (amount = TOTAL) => {
      const booking = await seedBooking();
      const payment = await create(booking.id);
      expect((await ipn(callbackFor(payment.paymentUrl))).body.RspCode).toBe('00');
      const refund = await prisma.refund.create({
        data: {
          paymentId: payment.paymentId,
          amount,
          reason: 'Cổng không phản hồi',
          createdAt: new Date(Date.now() - 5 * 60_000),
        },
      });
      return { booking, payment, refund };
    };
    const confirm = (id: string, token: string, body: object, key: string = randomUUID()) =>
      request(http)
        .post(`${PAYMENTS_PATH}/refunds/${id}/manual`)
        .set('Authorization', 'Bearer ' + token)
        .set('Idempotency-Key', key)
        .send(body);
    const claim = (id: string, token: string) =>
      request(http)
        .post(`${PAYMENTS_PATH}/refunds/${id}/manual/claim`)
        .set('Authorization', 'Bearer ' + token);
    const reference = () => 'FT' + randomUUID().slice(0, 12);
    const note = 'Đã chuyển khoản trả khách';

    it('lists the stuck refund and closes it once with the transfer reference', async () => {
      const admin = await seedActor('ADMIN');
      const { booking, payment, refund } = await stuckRefund();
      const pending = await request(http)
        .get(PAYMENTS_PATH + '/refunds/pending')
        .set('Authorization', 'Bearer ' + admin.token)
        .expect(200);
      expect(pending.body).toContainEqual(
        expect.objectContaining({ refundId: refund.id, bookingId: booking.id, amount: TOTAL }),
      );
      await claim(refund.id, admin.token).expect(200);

      const gateway = jest.spyOn(app.get(MockVnpayProvider), 'refund');
      const body = { reference: reference(), note };
      try {
        const [first, second] = await Promise.all([
          confirm(refund.id, admin.token, body),
          confirm(refund.id, admin.token, body),
        ]);
        for (const response of [first, second]) {
          expect(response.status).toBe(201);
          expect(response.body).toMatchObject({
            refundId: refund.id,
            amount: TOTAL,
            destination: 'BANK_TRANSFER',
          });
        }
        expect(gateway).not.toHaveBeenCalled();
      } finally {
        gateway.mockRestore();
      }
      const where = { id: payment.paymentId };
      expect((await prisma.payment.findUniqueOrThrow({ where })).status).toBe('REFUNDED');
      expect(
        await prisma.auditLog.findMany({
          where: { entityId: refund.id, action: 'refund.manually_confirmed' },
        }),
      ).toMatchObject([{ actorId: admin.id, metadata: { reference: body.reference, note } }]);
      expect(
        await prisma.outboxEvent.count({
          where: { aggregateId: refund.id, type: 'refund.succeeded' },
        }),
      ).toBe(1);
    });

    // Một lần chuyển khoản chỉ đóng được một khoản hoàn, nếu không admin có thể đóng nhầm hai khoản.
    it('refuses a reused reference, a settled refund and a refund the gateway may still answer', async () => {
      const admin = await seedActor('ADMIN');
      const used = { reference: reference(), note };
      const first = await stuckRefund();
      await claim(first.refund.id, admin.token).expect(200);
      await confirm(first.refund.id, admin.token, used).expect(201);

      const second = await stuckRefund();
      await claim(second.refund.id, admin.token).expect(200);
      const reused = await confirm(second.refund.id, admin.token, used).expect(409);
      expect(reused.body.code).toBe('CONFLICT');
      const again = await confirm(first.refund.id, admin.token, { reference: reference(), note });
      expect([again.status, again.body.code]).toEqual([409, 'REFUND_NOT_ALLOWED']);

      // R2 xét tuổi lúc nhận; dùng khoản thứ ba để tránh phát lại claim của chính admin.
      const recent = await stuckRefund();
      const where = { id: recent.refund.id };
      await prisma.refund.update({ where, data: { createdAt: new Date() } });
      const early = await claim(recent.refund.id, admin.token);
      expect([early.status, early.body.code]).toEqual([409, 'CONFLICT']);
      expect((await prisma.refund.findUniqueOrThrow({ where })).status).toBe('PENDING');
      expect(
        (await prisma.refund.findUniqueOrThrow({ where: { id: second.refund.id } })).status,
      ).toBe('PENDING');
    });

    it('is limited to admins and to a strict body', async () => {
      const admin = await seedActor('ADMIN');
      const { refund } = await stuckRefund(1_000);
      const body = { reference: reference(), note };
      const path = `${PAYMENTS_PATH}/refunds/${refund.id}/manual`;
      expect((await request(http).post(path).send(body).expect(401)).body.code).toBe(
        'UNAUTHENTICATED',
      );
      expect((await confirm(refund.id, ownerToken, body).expect(403)).body.code).toBe('FORBIDDEN');
      await request(http)
        .get(PAYMENTS_PATH + '/refunds/pending')
        .set('Authorization', 'Bearer ' + ownerToken)
        .expect(403);
      expect((await confirm(randomUUID(), admin.token, body).expect(404)).body.code).toBe(
        'NOT_FOUND',
      );
      for (const bad of [{ ...body, amount: 1 }, { note }, { ...body, reference: 'a b' }]) {
        expect((await confirm(refund.id, admin.token, bad).expect(400)).body.code).toBe(
          'VALIDATION_FAILED',
        );
      }
    });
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
      // PAY-7: IPN xác thực vẫn tất toán lượt cũ sau job hết hạn.
      expect((await ipn(late)).body.RspCode).toBe('00');
      expect((await get(payment.paymentId).expect(200)).body.status).toBe('SUCCEEDED');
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
        collected: null,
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

    it('issues one cash refund voucher and records one recovery across retries', async () => {
      const admin = await seedActor('ADMIN');
      const { id: bookingId } = await seedCashBooking();
      const { paymentId } = await collect(bookingId);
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

    // AC1/AC2: tiền, lịch, sổ, audit và Outbox có một kết quả chung dù request lặp hay đến đồng thời.
    it.each([false, true])(
      'settles cash once under concurrent collection (same key: %s)',
      async (sameKey) => {
        const { id: bookingId } = await seedCashBooking();
        const key = randomUUID();
        const body = { bookingId };
        const answers = await Promise.all([
          postCash('collected', body, { key }),
          postCash('collected', body, { key: sameKey ? key : randomUUID() }),
        ]);
        // Bấm đúp cùng key: lệnh đến sau có thể nhận "đang xử lý" và app gửi lại, không được thu lần hai.
        for (const { status, body: answer } of answers) {
          if (status !== 201) {
            expect(sameKey).toBe(true);
            expect(status).toBe(409);
            expect(answer).toMatchObject({ code: 'IDEMPOTENCY_IN_PROGRESS' });
          }
        }
        const first = await postCash('collected', body, { key }).expect(201);
        for (const { status, body: answer } of answers) {
          if (status === 201) expect(answer).toEqual(first.body);
        }
        expect(await collect(bookingId)).toEqual(first.body);
        await postCash('collected', body, { token: otherTechnicianToken, key }).expect(404);

        const { paymentId } = first.body as CashPaymentResponse;
        const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
        expect(payment).toMatchObject({
          method: 'CASH',
          provider: 'cash',
          amount: TOTAL,
          status: 'SUCCEEDED',
          paidAt: expect.any(Date),
        });
        expect(payment.expiresAt).toEqual(payment.paidAt);
        expect(payment.createdAt).toEqual(payment.paidAt);
        expect(await prisma.payment.count({ where: { bookingId } })).toBe(1);
        expect(await prisma.booking.findUnique({ where: { id: bookingId } })).toMatchObject({
          status: 'COMPLETED',
          paymentStatus: 'PAID',
          version: 1,
        });
        expect(await prisma.bookingStatusHistory.findMany({ where: { bookingId } })).toMatchObject([
          { from: 'WORK_DONE', to: 'COMPLETED', actorRole: 'SYSTEM' },
        ]);
        expect(await prisma.technicianLedgerEntry.findMany({ where: { bookingId } })).toMatchObject(
          [
            {
              paymentId,
              technicianId,
              kind: 'CASH_SETTLEMENT',
              amount: -55_000,
              originalAmount: 160_000,
              status: 'AVAILABLE',
            },
          ],
        );
        expect(
          await prisma.auditLog.findMany({
            where: { entityId: paymentId },
            orderBy: { action: 'asc' },
          }),
        ).toMatchObject([
          { action: 'payment.cash_collected', actorId: technicianId, actorRole: 'TECHNICIAN' },
          { action: 'payment.cash_confirmed', actorId: technicianId, actorRole: 'TECHNICIAN' },
        ]);
        expect(
          await prisma.outboxEvent.findMany({
            where: { aggregateId: paymentId },
            orderBy: { type: 'asc' },
          }),
        ).toEqual([
          expect.objectContaining({
            type: 'payment.cash_collected',
            payload: { paymentId, bookingId, customerId: ownerId, amount: TOTAL },
          }),
          expect.objectContaining({
            type: 'payment.cash_confirmed',
            payload: {
              paymentId,
              bookingId,
              technicianId,
              amount: TOTAL,
              paidAt: payment.paidAt?.toISOString(),
            },
          }),
        ]);
        expect((await getCollection(bookingId).expect(200)).body).toEqual({
          bookingId,
          total: TOTAL,
          state: 'PAID',
          method: 'CASH',
          expiresAt: null,
          paidAt: first.body.paidAt,
        });
        expect((await get(paymentId).expect(200)).body.status).toBe('SUCCEEDED');
        await get(paymentId, otherToken).expect(404);
        const customerRead = await request(http)
          .get(PAYMENTS_PATH + '/booking/' + bookingId)
          .auth(ownerToken, { type: 'bearer' })
          .expect(200);
        expect(customerRead.body.payment).toEqual({ ...first.body, method: 'CASH' });
        expect((await post(bookingId).expect(409)).body.code).toBe('PAYMENT_NOT_ALLOWED');
      },
    );

    it('settles a booking with a zero total', async () => {
      const { id: bookingId } = await seedBooking('WORK_DONE', 'UNPAID', technicianId, TOTAL);
      expect(await collect(bookingId)).toMatchObject({ amount: 0, status: 'SUCCEEDED' });
      expect(await prisma.technicianLedgerEntry.findMany({ where: { bookingId } })).toMatchObject([
        { kind: 'CASH_SETTLEMENT', amount: 160_000 },
      ]);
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

    // AC4: route xác nhận cũ trả 404 cho mọi vai trò, admin không dùng được lệnh thu của KTV.
    it('exposes cash collection only to technicians and removes the old confirmation route', async () => {
      const { id: bookingId } = await seedCashBooking();
      const admin = await seedActor('ADMIN');
      await postCash('collected', { bookingId }, { token: admin.token }).expect(403);
      for (const token of [ownerToken, technicianToken, admin.token]) {
        await postCash('confirm', { bookingId, paid: true }, { token }).expect(404);
      }
    });

    // AC5: áp dụng kết quả chuyển dữ liệu theo phạm vi fixture, để không đổi dữ liệu lịch của test khác.
    it.each(['PENDING', 'FAILED'] as const)(
      'allows CASH and gateway after legacy CASH %s is cancelled',
      async (status) => {
        const cashBooking = await seedCashBooking();
        const gatewayBooking = await seedCashBooking();
        const legacy = await prisma.payment.createManyAndReturn({
          data: [cashBooking, gatewayBooking].map(({ id }) => ({
            bookingId: id,
            amount: TOTAL,
            method: 'CASH',
            provider: 'cash',
            status,
            txnRef: randomUUID(),
            expiresAt: new Date(Date.now() + 86_400_000),
          })),
        });
        expect((await getCollection(cashBooking.id).expect(200)).body.state).toBe('READY');
        await prisma.payment.updateMany({
          where: { id: { in: legacy.map(({ id }) => id) } },
          data: { status: 'CANCELLED' },
        });
        expect((await getCollection(cashBooking.id).expect(200)).body.state).toBe('READY');
        const cash = await collect(cashBooking.id);
        const gateway = await create(gatewayBooking.id);
        expect(cash.status).toBe('SUCCEEDED');
        expect(gateway.status).toBe('PENDING');
        expect(legacy.map(({ id }) => id)).not.toContain(cash.paymentId);
        expect(legacy.map(({ id }) => id)).not.toContain(gateway.paymentId);
      },
    );

    // AC1: lỗi sau khi ghi sổ phải hoàn tác cả dữ liệu vừa ghi, rồi thử lại được bằng cùng key.
    it('rolls back settlement when recording the ledger fails', async () => {
      const { id: bookingId } = await seedCashBooking();
      const earnings = app.get(EarningService);
      const recordCash = earnings.recordCash.bind(earnings);
      const failure = jest
        .spyOn(earnings, 'recordCash')
        .mockImplementationOnce(async (event, tx) => {
          await recordCash(event, tx);
          throw new Error('Không thể ghi sổ');
        });
      const key = randomUUID();
      try {
        await postCash('collected', { bookingId }, { key }).expect(500);
      } finally {
        failure.mockRestore();
      }
      expect(await prisma.booking.findUnique({ where: { id: bookingId } })).toMatchObject({
        status: 'WORK_DONE',
        paymentStatus: 'UNPAID',
        version: 0,
      });
      expect(await prisma.payment.count({ where: { bookingId } })).toBe(0);
      expect(await prisma.bookingStatusHistory.count({ where: { bookingId } })).toBe(0);
      expect(await prisma.technicianLedgerEntry.count({ where: { bookingId } })).toBe(0);
      expect(await prisma.auditLog.count({ where: { entityId: bookingId } })).toBe(0);
      expect(await prisma.outboxEvent.count({ where: { aggregateId: bookingId } })).toBe(0);
      await postCash('collected', { bookingId }, { key }).expect(201);
    });

    describe('cash isolation from gateway jobs', () => {
      let worker: TestingModule;

      beforeAll(async () => {
        worker = await Test.createTestingModule({ imports: [CoreModule, PaymentsWorkerModule] })
          .overrideProvider(WorkerHost)
          .useValue({})
          .compile();
        await worker.init();
      });

      afterAll(async () => {
        await worker?.close();
      });

      it('isolates cash from gateway callbacks and expiry even with a gateway-shaped reference', async () => {
        const { id: bookingId } = await seedCashBooking();
        const gateway = await create((await seedBooking()).id);
        const txnRef = randomUUID().replaceAll('-', '').slice(0, 24);
        // Khoản chờ cũ vẫn không thuộc cổng dù mã tham chiếu giống một giao dịch cổng.
        const { id: paymentId } = await prisma.payment.create({
          data: {
            bookingId,
            amount: TOTAL,
            method: 'CASH',
            status: 'PENDING',
            txnRef,
            provider: 'mock-vnpay',
            expiresAt: new Date(),
          },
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
