/**
 * E2E HC-126: gọi HTTP qua AppModule với cấu hình VNPay giả và PostgreSQL.
 * Kiểm trang quay về, IPN đồng thời và sổ cái theo ADR-0009.
 */
import './vnpay-env';
import { EarningService } from '../src/modules/payments/service/earning.service';
import { OutboxService } from '../src/common/outbox/outbox.service';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import {
  MOBILE_TOP_UP_RETURN_URL,
  mobileDebtPaymentReturnUrl,
  mobilePaymentReturnUrl,
  paymentSucceededSchema,
  signVnpParams,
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

describe('VNPay browser return (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let config: AppConfig;
  let customerId: string;
  let customerToken: string;
  let technicianId: string;
  let technicianToken: string;

  let serviceId: string;
  let transactionNo = 126_000_000;

  const actor = async (role: UserRole) => {
    const { id } = await prisma.user.create({
      data: {
        email: `hc126-${randomUUID()}@example.com`,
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

    await prisma.technicianProfile.create({
      data: { userId: technicianId, skills: ['CLEANING'], serviceAreas: [] },
    });
    const service = await prisma.service.create({
      data: {
        code: `hc126-${randomUUID()}`,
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
        code: `HC126-${randomUUID()}`,
        customerId,
        technicianId,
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

  const visit = (params: Record<string, string>) =>
    request(http)
      .get(API + '/vnpay/return')
      .query(params)
      .expect(200)
      .expect('Content-Type', /text\/html/);
  const mobile = { returnTo: 'MOBILE' };
  const open = async () => {
    const { id: bookingId } = await seedBooking();
    const payment = (await post('', { bookingId, ...mobile }).expect(201))
      .body as CreatePaymentResponse;
    return { ...payment, bookingId };
  };
  const checkUrl = (url: string) => {
    expect(new URL(url).searchParams.get('vnp_ReturnUrl')).toBe(config.get('VNPAY_RETURN_URL'));
  };
  const checkPage = (html: string, link: string) => {
    expect(html).toContain('http-equiv="refresh"');
    expect(html).toContain('url=' + link);
    expect(html).toContain('href="' + link + '"');
    expect(html).toContain('Quay lại HomeCare');
    expect(html).toMatch(/<h1>Thanh toán thành công<\/h1>/);
    expect(html).not.toMatch(/<script|<img|<iframe/i);
  };

  // PAY-7: cùng một khoản trừ tiền qua hai đường, kể cả sau khi hết hạn.
  it.each(['return', 'ipn', 'concurrent'])('settles once with %s first', async (order) => {
    const { paymentId, bookingId, paymentUrl } = await open();
    checkUrl(paymentUrl);
    await prisma.payment.update({
      where: { id: paymentId },
      data: { status: 'EXPIRED', expiresAt: new Date(Date.now() - 1000) },
    });
    const params = signed({
      ...paramsFor(paymentUrl),
      vnp_OrderInfo: '<script>foreign-marker</script>',
    });
    if (order === 'ipn') expect(await ipn(params)).toBe('00');
    const [page] = await Promise.all([
      visit(params),
      order === 'concurrent' ? ipn(params) : undefined,
    ]);
    if (order === 'return') expect(await ipn(params)).toBe('02');
    checkPage(page.text, mobilePaymentReturnUrl(bookingId));
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.headers['referrer-policy']).toBe('no-referrer');
    expect(page.headers['cross-origin-opener-policy']).toBe('unsafe-none');
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    expect(page.text).not.toContain('foreign-marker');
    expect(page.text).not.toContain(params.vnp_SecureHash);
    expect(
      await prisma.paymentEvent.count({
        where: { paymentId, kind: 'return', signatureValid: true },
      }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({ where: { entityId: paymentId, action: 'payment.succeeded' } }),
    ).toBe(1);
    const events = await prisma.outboxEvent.findMany({
      where: { aggregateId: paymentId, type: 'payment.succeeded' },
    });
    expect(events).toHaveLength(1);
    // HC-57: phát lại cùng sự kiện như relay sau khi worker khởi động lại.
    const payload = paymentSucceededSchema.parse(events[0].payload);
    await app.get(EarningService).recordPayment(payload);
    await app.get(EarningService).recordPayment(payload);
    expect(
      await prisma.technicianLedgerEntry.count({ where: { bookingId, kind: 'EARNING' } }),
    ).toBe(1);
  });

  // HC-126: URL ký luôn là HTTPS, đường về ứng dụng lấy từ chính dòng tìm được.
  it('returns to the debt and top-up screens', async () => {
    const booking = await seedBooking('CANCELLED');
    const debt = await prisma.customerDebt.create({
      data: {
        bookingId: booking.id,
        customerId,
        technicianId,
        kind: 'LATE_CANCELLATION',
        amount: 30000,
        technicianShare: 24000,
      },
    });
    const checkout = (await post('/debts/' + debt.id + '/checkout', mobile).expect(201))
      .body as CreatePaymentResponse;
    checkUrl(checkout.paymentUrl);
    checkPage(
      (await visit(signed(paramsFor(checkout.paymentUrl)))).text,
      mobileDebtPaymentReturnUrl(debt.id),
    );
    expect((await prisma.customerDebt.findUniqueOrThrow({ where: { id: debt.id } })).status).toBe(
      'PAID',
    );
    await prisma.technicianLedgerEntry.create({
      data: {
        technicianId,
        kind: 'CASH_SETTLEMENT',
        amount: -50000,
        status: 'AVAILABLE',
        availableAt: new Date(),
        releasedAt: new Date(),
        sourceKey: randomUUID(),
      },
    });
    const { paymentUrl, topUpId } = (await post('/top-ups', mobile, technicianToken).expect(201))
      .body;
    checkUrl(paymentUrl);
    const params = signed(paramsFor(paymentUrl));
    checkPage((await visit(params)).text, MOBILE_TOP_UP_RETURN_URL);
    expect(await ipn(params)).toBe('02');
    expect(
      await prisma.technicianLedgerEntry.count({
        where: { sourceKey: 'technician.top_up_succeeded:' + topUpId },
      }),
    ).toBe(1);
  });

  // ADR-0003: kể cả trường điều hướng có chữ ký cũng không được phép chọn đích.
  it('rejects invalid, ambiguous and redirected callbacks', async () => {
    const { paymentId, paymentUrl } = await open();
    const params = paramsFor(paymentUrl);
    const valid = signed(params);
    for (const query of [
      { ...valid, vnp_SecureHash: 'bad' },
      signed({ ...params, vnp_TxnRef: 'UNKNOWN126' }),
      signed({ ...params, url: 'https://foreign.test/' }),
      { ...valid, redirect: 'https://foreign.test/' },
    ]) {
      const page = await visit(query);
      expect(page.text).not.toMatch(/homecare:|foreign|refresh/i);
    }
    const repeated = new URLSearchParams(valid);
    repeated.append('vnp_TxnRef', params.vnp_TxnRef);
    const duplicate = await request(http)
      .get(API + '/vnpay/return')
      .query(repeated.toString())
      .expect(200);
    expect(duplicate.text).not.toMatch(/homecare:|refresh/i);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe(
      'PENDING',
    );
  });

  // ADR-0009: rollback không được báo thành công hoặc khiến trình duyệt nhận lỗi 500.
  it('shows pending on rollback and failure on a confirmed refusal', async () => {
    const { paymentUrl, paymentId } = await open();
    const params = paramsFor(paymentUrl);
    const spy = jest
      .spyOn(app.get(OutboxService), 'enqueue')
      .mockRejectedValueOnce(new Error('rollback'));
    try {
      expect((await visit(signed(params))).text).toMatch(/đang xác nhận/i);
    } finally {
      spy.mockRestore();
    }
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe(
      'PENDING',
    );
    expect((await visit(signed({ ...params, vnp_ResponseCode: '24' }))).text).toMatch(
      /chưa thành công/i,
    );
  });
});
