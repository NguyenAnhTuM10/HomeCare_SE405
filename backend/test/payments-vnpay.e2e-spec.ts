/**
 * E2E HC-125: ứng dụng chạy với VNPAY_PROVIDER=vnpay, dùng HTTP và PostgreSQL thật.
 * Kiểm IPN của cổng chính thức, luật đổi cổng khi còn phiên chờ và hoàn tiền qua API của VNPay (HC-127).
 */
// Phải đứng trước AppModule: đặt env của cổng chính thức trước khi ConfigModule đọc.
import { MOCK_HASH_SECRET } from './vnpay-env';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import {
  signVnpFields,
  signVnpParams,
  VNP_REFUND_RESPONSE_FIELDS,
  type CreatePaymentResponse,
  type UserRole,
} from '@homecare/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppConfig } from '../src/common/config/app-config';
import { PrismaService } from '../src/common/prisma/prisma.service';
import type { BookingStatus } from '../src/generated/prisma/client';
import { TokenService } from '../src/modules/identity';

const API = '/api/v1/payments';
const TOTAL = 215_000;
const OTHER_PROVIDER = 'mock-vnpay';
const SESSION_MS = 10 * 60_000;

describe('Official VNPay gateway (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let config: AppConfig;
  let customerId: string;
  let customerToken: string;
  let technicianId: string;
  let technicianToken: string;
  let adminToken: string;
  let serviceId: string;
  let transactionNo = 125_000_000;

  const actor = async (role: UserRole) => {
    const { id } = await prisma.user.create({
      data: {
        email: `hc125-${randomUUID()}@example.com`,
        fullName: 'Người dùng kiểm thử VNPay',
        passwordHash: 'not-used',
        role,
      },
    });
    return { id, token: await app.get(TokenService).signAccessToken({ id, role }, randomUUID()) };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    config = app.get(AppConfig);
    ({ id: customerId, token: customerToken } = await actor('CUSTOMER'));
    ({ id: technicianId, token: technicianToken } = await actor('TECHNICIAN'));
    adminToken = (await actor('ADMIN')).token;
    await prisma.technicianProfile.create({
      data: { userId: technicianId, skills: ['CLEANING'], serviceAreas: [] },
    });
    const service = await prisma.service.create({
      data: {
        code: `hc125-${randomUUID()}`,
        domain: 'CLEANING',
        title: 'Dịch vụ kiểm thử VNPay',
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

  // Lùi dần từng giờ để các lịch không trùng khung giờ.
  let nextSlot = Date.now() - 3_600_000;
  const seedBooking = (status: BookingStatus = 'WORK_DONE') => {
    const scheduledEnd = new Date(nextSlot);
    nextSlot -= 3_600_000;
    return prisma.booking.create({
      data: {
        code: `HC125-${randomUUID()}`,
        customerId,
        serviceId,
        addressSnapshot: {},
        lat: 10.78,
        lng: 106.7,
        scheduledStart: new Date(nextSlot),
        scheduledEnd,
        subtotal: 200_000,
        platformFee: 15_000,
        total: TOTAL,
        status,
      },
    });
  };

  const post = (path: string, body: object = {}, token = customerToken) =>
    request(http)
      .post(API + path)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())
      .send(body);

  const paramsFor = (paymentUrl: string) => {
    const checkout = new URL(paymentUrl).searchParams;
    return {
      vnp_TmnCode: checkout.get('vnp_TmnCode')!,
      vnp_TxnRef: checkout.get('vnp_TxnRef')!,
      vnp_Amount: checkout.get('vnp_Amount')!,
      vnp_TransactionNo: String(++transactionNo),
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
    };
  };

  const signed = (
    params: Record<string, string>,
    secret: string = config.get('VNPAY_HASH_SECRET'),
  ) => ({ ...params, vnp_SecureHash: signVnpParams(params, secret) });

  const ipn = async (params: Record<string, string>) =>
    (
      await request(http)
        .get(`${API}/vnpay/ipn`)
        .query(new URLSearchParams(params).toString())
        .expect(200)
    ).body.RspCode as string;

  const paidBooking = async () => {
    const booking = await seedBooking();
    const checkout = (await post('', { bookingId: booking.id }).expect(201))
      .body as CreatePaymentResponse;
    expect(await ipn(signed(paramsFor(checkout.paymentUrl)))).toBe('00');
    return { booking, checkout };
  };

  // HC-125: IPN của cổng chính thức đi đúng bảng quyết định sẵn có (ADR-0003), khóa của cổng mock vô hiệu.
  it('confirms a correctly signed IPN once and refuses tampered or mock-signed ones', async () => {
    const booking = await seedBooking();
    const checkout = (await post('', { bookingId: booking.id }).expect(201))
      .body as CreatePaymentResponse;
    const url = new URL(checkout.paymentUrl);
    expect(url.origin).toBe('https://sandbox.vnpayment.vn');
    expect(url.searchParams.get('vnp_TmnCode')).toBe('TESTVNP1');
    expect(url.searchParams.get('vnp_OrderInfo')).toMatch(/^Thanh toan lich HC125-[0-9a-f-]+$/);
    expect(url.searchParams.has('vnp_BankCode')).toBe(false);
    const where = { id: checkout.paymentId };
    expect(await prisma.payment.findUniqueOrThrow({ where })).toMatchObject({
      provider: 'vnpay',
      status: 'PENDING',
    });

    const params = paramsFor(checkout.paymentUrl);
    const valid = signed(params);
    const changedHash =
      (valid.vnp_SecureHash[0] === '0' ? '1' : '0') + valid.vnp_SecureHash.slice(1);
    expect(await ipn({ ...valid, vnp_SecureHash: changedHash })).toBe('97');
    expect(await ipn(signed(params, MOCK_HASH_SECRET))).toBe('97');
    expect(await ipn(signed({ ...params, vnp_Amount: '100' }))).toBe('04');
    expect((await prisma.payment.findUniqueOrThrow({ where })).status).toBe('PENDING');

    expect(await ipn(valid)).toBe('00');
    expect((await prisma.payment.findUniqueOrThrow({ where })).status).toBe('SUCCEEDED');
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).toMatchObject({
      status: 'COMPLETED',
      paymentStatus: 'PAID',
    });
    const counts = async () => [
      await prisma.auditLog.count({
        where: { action: 'payment.succeeded', entityId: checkout.paymentId },
      }),
      await prisma.outboxEvent.count({
        where: { type: 'payment.succeeded', aggregateId: checkout.paymentId },
      }),
    ];
    expect(await counts()).toEqual([1, 1]);

    expect(await ipn(valid)).toBe('02');
    expect(await counts()).toEqual([1, 1]);
  });

  // Phiên chờ của cổng kia: dựng URL lại bằng cổng hiện tại thì IPN sau đó không bao giờ khớp được.
  describe('a pending session opened by the other gateway', () => {
    const pendingPayment = (bookingId: string, debtId?: string) =>
      prisma.payment.create({
        data: {
          bookingId,
          debtId,
          amount: debtId ? 30_000 : TOTAL,
          method: 'GATEWAY',
          provider: OTHER_PROVIDER,
          txnRef: randomUUID().replaceAll('-', '').slice(0, 24).toUpperCase(),
          expiresAt: new Date(Date.now() + SESSION_MS),
        },
      });
    const expire = (id: string) =>
      prisma.payment.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const seedDebt = (bookingId: string, kind: 'LATE_CANCELLATION' | 'UNPAID_SERVICE') =>
      prisma.customerDebt.create({
        data: {
          bookingId,
          customerId,
          technicianId,
          kind,
          amount: kind === 'UNPAID_SERVICE' ? TOTAL : 30_000,
          technicianShare: kind === 'UNPAID_SERVICE' ? 0 : 24_000,
        },
      });

    // Cùng một kịch bản cho ba đường mở phiên: còn hạn thì 409 và không thêm dòng, hết hạn thì mở mới.
    const expectBlockedThenReplaced = async (
      bookingId: string,
      pendingId: string,
      open: () => request.Test,
    ) => {
      const blocked = await open().expect(409);
      expect(blocked.body.code).toBe('PAYMENT_NOT_ALLOWED');
      expect(blocked.body.paymentUrl).toBeUndefined();
      expect(await prisma.payment.count({ where: { bookingId } })).toBe(1);

      await expire(pendingId);
      const created = (await open().expect(201)).body as CreatePaymentResponse;
      expect(created.paymentId).not.toBe(pendingId);
      expect(
        await prisma.payment.findUniqueOrThrow({ where: { id: created.paymentId } }),
      ).toMatchObject({ provider: 'vnpay', status: 'PENDING' });
    };

    it('blocks a booking payment until it expires', async () => {
      const { id: bookingId } = await seedBooking();
      const pending = await pendingPayment(bookingId);
      await expectBlockedThenReplaced(bookingId, pending.id, () => post('', { bookingId }));
    });

    it('blocks a debt payment until it expires', async () => {
      const { id: bookingId } = await seedBooking('CANCELLED');
      const debt = await seedDebt(bookingId, 'LATE_CANCELLATION');
      const pending = await pendingPayment(bookingId, debt.id);
      await expectBlockedThenReplaced(bookingId, pending.id, () =>
        post(`/debts/${debt.id}/checkout`),
      );
    });

    // Nợ dịch vụ dùng lại phiên trả tiền lịch mở trước khi thành nợ, nên nhánh đó cũng phải chặn.
    it('blocks an unpaid-service debt that would reuse the booking session', async () => {
      const { id: bookingId } = await seedBooking();
      const pending = await pendingPayment(bookingId);
      const debt = await seedDebt(bookingId, 'UNPAID_SERVICE');
      await expectBlockedThenReplaced(bookingId, pending.id, () =>
        post(`/debts/${debt.id}/checkout`),
      );
    });

    it('blocks a technician top-up until it expires', async () => {
      const now = new Date();
      await prisma.technicianLedgerEntry.create({
        data: {
          technicianId,
          kind: 'CASH_SETTLEMENT',
          amount: -350_000,
          status: 'AVAILABLE',
          availableAt: now,
          releasedAt: now,
          sourceKey: `hc125:${randomUUID()}`,
        },
      });
      const pending = await prisma.technicianTopUp.create({
        data: {
          technicianId,
          amount: 350_000,
          provider: OTHER_PROVIDER,
          txnRef: randomUUID().replaceAll('-', '').slice(0, 24).toUpperCase(),
          expiresAt: new Date(Date.now() + SESSION_MS),
        },
      });
      const open = () => post('/top-ups', {}, technicianToken);

      const blocked = await open().expect(409);
      expect(blocked.body.code).toBe('PAYMENT_NOT_ALLOWED');
      expect(blocked.body.paymentUrl).toBeUndefined();
      expect(await prisma.technicianTopUp.count({ where: { technicianId } })).toBe(1);

      await prisma.technicianTopUp.update({
        where: { id: pending.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const { topUpId } = (await open().expect(201)).body as { topUpId: string };
      expect(topUpId).not.toBe(pending.id);
      expect(
        await prisma.technicianTopUp.findUniqueOrThrow({ where: { id: topUpId } }),
      ).toMatchObject({ provider: 'vnpay', status: 'PENDING' });
    });
  });

  // HC-127: ba nhánh của câu trả lời hoàn tiền. Fetch giả đóng vai VNPay, không gọi ra mạng.
  describe('a refund through the VNPay API', () => {
    // Trả lời đúng theo yêu cầu vừa nhận, ký bằng khóa của cổng như VNPay.
    const gateway = (answer: (sent: Record<string, string>) => Record<string, string>) =>
      jest.spyOn(global, 'fetch').mockImplementation((_url, init) => {
        const sent = JSON.parse(init!.body as string) as Record<string, string>;
        return Promise.resolve(new Response(JSON.stringify(answer(sent))));
      });
    const signedAnswer = (sent: Record<string, string>, override: Record<string, string> = {}) => {
      const body = {
        vnp_ResponseId: randomUUID().replaceAll('-', ''),
        vnp_Command: 'refund',
        vnp_ResponseCode: '00',
        vnp_Message: 'Success',
        vnp_TmnCode: sent.vnp_TmnCode!,
        vnp_TxnRef: sent.vnp_TxnRef!,
        vnp_Amount: sent.vnp_Amount!,
        vnp_TransactionNo: String(++transactionNo),
        vnp_TransactionType: sent.vnp_TransactionType!,
        vnp_TransactionStatus: '05',
        ...override,
      };
      const secret = config.get('VNPAY_HASH_SECRET');
      return { ...body, vnp_SecureHash: signVnpFields(body, VNP_REFUND_RESPONSE_FIELDS, secret) };
    };
    const refund = (bookingId: string, key: string) =>
      post('/refunds', { bookingId, amount: TOTAL, reason: 'Hoàn thử' }, adminToken).set(
        'Idempotency-Key',
        key,
      );
    const rows = (paymentId: string) => prisma.refund.findMany({ where: { paymentId } });
    const paymentStatus = async (id: string) =>
      (await prisma.payment.findUniqueOrThrow({ where: { id } })).status;
    let fetchSpy: jest.SpyInstance | undefined;
    afterEach(() => fetchSpy?.mockRestore());

    it('completes the refund when VNPay accepts it', async () => {
      const { booking, checkout } = await paidBooking();
      const spy = gateway((sent) => signedAnswer(sent));
      fetchSpy = spy;
      await refund(booking.id, randomUUID()).expect(201);
      expect(await rows(checkout.paymentId)).toMatchObject([
        { status: 'SUCCEEDED', providerRefundRef: String(transactionNo) },
      ]);
      expect(await paymentStatus(checkout.paymentId)).toBe('REFUNDED');
      // Ngày giao dịch gửi đi phải đúng vnp_CreateDate đã ký lúc mở checkout.
      const sent = JSON.parse(spy.mock.calls[0]![1]!.body as string) as Record<string, string>;
      expect(sent).toMatchObject({
        vnp_TransactionDate: new URL(checkout.paymentUrl).searchParams.get('vnp_CreateDate'),
        vnp_TransactionType: '02',
        vnp_Amount: String(TOTAL * 100),
      });
    });

    it('keeps the refund PENDING on an unsigned 99 and retries with the same request id', async () => {
      const { booking, checkout } = await paidBooking();
      const key = randomUUID();
      const spy = gateway(() => ({ vnp_ResponseCode: '99', vnp_Message: 'Unexpected error' }));
      fetchSpy = spy;
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await refund(booking.id, key).expect(503);
        expect(response.body.code).toBe('DEPENDENCY_UNAVAILABLE');
      }
      expect(await rows(checkout.paymentId)).toMatchObject([{ status: 'PENDING' }]);
      expect(await paymentStatus(checkout.paymentId)).toBe('SUCCEEDED');
      const ids = spy.mock.calls.map(
        ([, init]) => (JSON.parse(init!.body as string) as Record<string, string>).vnp_RequestId,
      );
      expect(ids).toHaveLength(2);
      expect(ids[0]).toBe(ids[1]);
    });

    // Khoản hoàn đã gửi qua cổng khác trước khi đổi VNPAY_PROVIDER: hỏi nhầm cổng sẽ đóng khoản và nhả hạn mức.
    it('does not ask this gateway about a pending refund of the other one', async () => {
      const { booking, checkout } = await paidBooking();
      const key = randomUUID();
      const spy = gateway(() => ({ vnp_ResponseCode: '99' }));
      fetchSpy = spy;
      await refund(booking.id, key).expect(503);
      const where = { id: checkout.paymentId };
      await prisma.payment.update({ where, data: { provider: OTHER_PROVIDER } });
      const response = await refund(booking.id, key).expect(503);
      expect(response.body.code).toBe('DEPENDENCY_UNAVAILABLE');
      expect(spy).toHaveBeenCalledTimes(1);
      expect(await rows(checkout.paymentId)).toMatchObject([{ status: 'PENDING' }]);
    });

    it('closes the refund as FAILED on a signed refusal and frees the limit', async () => {
      const { booking, checkout } = await paidBooking();
      fetchSpy = gateway((sent) => signedAnswer(sent, { vnp_ResponseCode: '95' }));
      // Lần hai hoàn lại toàn bộ: nếu khoản trước còn chiếm hạn mức thì mã lỗi đã là REFUND_AMOUNT_EXCEEDED.
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await refund(booking.id, randomUUID()).expect(409);
        expect(response.body.code).toBe('REFUND_NOT_ALLOWED');
      }
      expect((await rows(checkout.paymentId)).map(({ status }) => status)).toEqual([
        'FAILED',
        'FAILED',
      ]);
      expect(await paymentStatus(checkout.paymentId)).toBe('SUCCEEDED');
    });
  });
});
