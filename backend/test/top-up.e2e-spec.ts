/**
 * E2E HC-107/HC-128: Jest gọi API nạp tiền và kiểm số dư KTV qua Prisma.
 * ADR-0009 yêu cầu chỉ ghi có một lần kể cả khi cổng xác nhận sau hạn.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { signVnpParams, type CreateTopUpResponse } from '@homecare/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppConfig } from '../src/common/config/app-config';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';
import { LedgerRepository } from '../src/modules/payments/repository/ledger.repository';
import { DispatchLimitBootstrapService } from '../src/modules/payments/service/dispatch-limit-bootstrap.service';
import { DispatchLimitService } from '../src/modules/payments/service/dispatch-limit.service';
import { TechnicianDispatchEventsHandler } from '../src/modules/technician/technician-dispatch-events.handler';

const PATH = '/api/v1/payments/top-ups';
const testArea = 'HC107-' + randomUUID();

describe('Technician debt top-up (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let config: AppConfig;
  let technicianId: string;
  let token: string;
  let adminToken: string;
  let customerToken: string;
  let otherToken: string;

  const actor = async (role: 'ADMIN' | 'CUSTOMER' | 'TECHNICIAN') => {
    const user = await prisma.user.create({
      data: {
        email: `hc107-${randomUUID()}@example.com`,
        fullName: 'HC107 test',
        passwordHash: 'unused',
        role,
      },
    });
    return {
      id: user.id,
      token: await app.get(TokenService).signAccessToken({ id: user.id, role }, randomUUID()),
    };
  };

  const post = (
    key: string | null = randomUUID(),
    body: Record<string, unknown> = {},
    auth: string | null = token,
  ) => {
    const call = request(http).post(PATH).send(body);
    if (key) call.set('Idempotency-Key', key);
    if (auth) call.set('Authorization', `Bearer ${auth}`);
    return call;
  };

  const ipn = (url: string, overrides: Record<string, string> = {}, badSignature = false) => {
    const checkout = new URL(url).searchParams;
    const params = {
      vnp_TmnCode: checkout.get('vnp_TmnCode')!,
      vnp_TxnRef: checkout.get('vnp_TxnRef')!,
      vnp_Amount: checkout.get('vnp_Amount')!,
      vnp_TransactionNo: '107000000001',
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      ...overrides,
    };
    const signature = signVnpParams(params, config.get('VNPAY_HASH_SECRET'));
    return request(http)
      .get('/api/v1/payments/vnpay/ipn')
      .query({
        ...params,
        vnp_SecureHash: badSignature ? '0'.repeat(128) : signature,
      });
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    config = app.get(AppConfig);
    const technician = await actor('TECHNICIAN');
    technicianId = technician.id;
    token = technician.token;
    otherToken = (await actor('TECHNICIAN')).token;
    adminToken = (await actor('ADMIN')).token;
    customerToken = (await actor('CUSTOMER')).token;
    await prisma.technicianProfile.create({
      data: {
        userId: technicianId,
        skills: ['CLEANING'],
        serviceAreas: [testArea],
        isOnline: true,
      },
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('suspends dispatch below the limit, credits only valid IPN once, then resumes', async () => {
    const now = new Date();
    await prisma.technicianLedgerEntry.create({
      data: {
        technicianId,
        kind: 'CASH_SETTLEMENT',
        amount: -350_000,
        status: 'AVAILABLE',
        availableAt: now,
        releasedAt: now,
        sourceKey: `hc107:${randomUUID()}`,
      },
    });
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('payments.ledger.balance'), hashtext(${technicianId}::uuid::text))`;
      await app.get(DispatchLimitService).reconcile(technicianId, tx);
    });
    const suspended = await prisma.outboxEvent.findFirstOrThrow({
      where: { type: 'technician.dispatch_suspended', aggregateId: technicianId },
    });
    await app.get(TechnicianDispatchEventsHandler).suspend(suspended.payload);
    expect(
      (
        await request(http)
          .get('/api/v1/technicians')
          .query({ area: testArea, skill: 'CLEANING' })
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200)
      ).body,
    ).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: technicianId })]));

    expect((await post(null).expect(400)).body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    await post(randomUUID(), {}, null).expect(401);
    await post(randomUUID(), {}, customerToken).expect(403);
    await post(randomUUID(), { amount: 350_000 }).expect(400);
    const key = randomUUID();
    const created = (await post(key, { returnTo: 'MOBILE' }).expect(201))
      .body as CreateTopUpResponse;
    expect(created.amount).toBe(350_000);
    expect(new URL(created.paymentUrl).searchParams.get('vnp_ReturnUrl')).toBe(
      'homecare://technician/earnings',
    );
    expect((await post(key, { returnTo: 'MOBILE' }).expect(201)).body.topUpId).toBe(
      created.topUpId,
    );
    expect((await post().expect(201)).body.topUpId).toBe(created.topUpId);
    await request(http)
      .get(`${PATH}/${created.topUpId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404);

    expect((await ipn(created.paymentUrl, {}, true).expect(200)).body.RspCode).toBe('97');
    expect((await ipn(created.paymentUrl, { vnp_Amount: '1' }).expect(200)).body.RspCode).toBe(
      '04',
    );
    expect(
      await prisma.technicianLedgerEntry.count({ where: { technicianId, kind: 'TOP_UP' } }),
    ).toBe(0);
    expect((await ipn(created.paymentUrl).expect(200)).body.RspCode).toBe('00');
    expect((await ipn(created.paymentUrl).expect(200)).body.RspCode).toBe('02');
    expect(
      await prisma.technicianLedgerEntry.count({ where: { technicianId, kind: 'TOP_UP' } }),
    ).toBe(1);
    expect(
      await prisma.paymentEvent.count({
        where: {
          kind: 'ipn',
          provider: 'mock-vnpay',
          payload: {
            path: ['vnp_TxnRef'],
            equals: new URL(created.paymentUrl).searchParams.get('vnp_TxnRef')!,
          },
        },
      }),
    ).toBe(4);
    expect(
      (
        await request(http)
          .get(`${PATH}/${created.topUpId}`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200)
      ).body,
    ).toMatchObject({ status: 'SUCCEEDED', amount: 350_000 });
    const resumed = await prisma.outboxEvent.findFirstOrThrow({
      where: { type: 'technician.dispatch_resumed', aggregateId: technicianId },
    });
    await app.get(TechnicianDispatchEventsHandler).resume(resumed.payload);
    expect(
      (
        await request(http)
          .get('/api/v1/technicians')
          .query({ area: testArea, skill: 'CLEANING' })
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200)
      ).body,
    ).toEqual(expect.arrayContaining([expect.objectContaining({ id: technicianId })]));
    const earnings = await request(http)
      .get('/api/v1/payments/earnings/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(earnings.body).toMatchObject({
      totals: { available: 0 },
      dispatchSuspended: false,
      debtLimit: 300_000,
    });
  });

  // HC-107: worker khởi động đối soát sổ âm có từ trước; khởi động lại không được phát sự kiện lặp.
  it('suspends an old debtor once when the worker bootstraps, even after a restart', async () => {
    const debtor = await actor('TECHNICIAN');
    await prisma.technicianProfile.create({
      data: { userId: debtor.id, skills: ['CLEANING'], serviceAreas: [] },
    });
    const now = new Date();
    await prisma.technicianLedgerEntry.create({
      data: {
        technicianId: debtor.id,
        kind: 'CASH_SETTLEMENT',
        amount: -400_000,
        status: 'AVAILABLE',
        availableAt: now,
        releasedAt: now,
        sourceKey: `hc107:${randomUUID()}`,
      },
    });
    const bootstrap = new DispatchLimitBootstrapService(
      prisma,
      app.get(LedgerRepository),
      app.get(DispatchLimitService),
    );
    const events = () =>
      prisma.outboxEvent.count({
        where: { type: 'technician.dispatch_suspended', aggregateId: debtor.id },
      });
    expect(await events()).toBe(0);
    await bootstrap.onModuleInit();
    expect(await events()).toBe(1);
    await bootstrap.onModuleInit();
    expect(await events()).toBe(1);
  });

  it('refuses to reuse a checkout for a changed debt and replaces it after expiry', async () => {
    const now = new Date();
    await prisma.technicianLedgerEntry.create({
      data: {
        technicianId,
        kind: 'CASH_SETTLEMENT',
        amount: -50_000,
        status: 'AVAILABLE',
        availableAt: now,
        releasedAt: now,
        sourceKey: `hc107:${randomUUID()}`,
      },
    });
    const old = (await post().expect(201)).body as CreateTopUpResponse;
    expect(old.amount).toBe(50_000);
    await prisma.technicianLedgerEntry.create({
      data: {
        technicianId,
        kind: 'CASH_SETTLEMENT',
        amount: -10_000,
        status: 'AVAILABLE',
        availableAt: now,
        releasedAt: now,
        sourceKey: `hc107:${randomUUID()}`,
      },
    });
    expect((await post().expect(409)).body.code).toBe('CONFLICT');
    await prisma.technicianTopUp.update({
      where: { id: old.topUpId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(
      (
        await request(http)
          .get(`${PATH}/${old.topUpId}`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200)
      ).body.status,
    ).toBe('EXPIRED');
    // HC-128: khoản nạp cũ được ghi có đúng một lần, chỉ mở lại phần còn thiếu.
    expect(
      (await ipn(old.paymentUrl, { vnp_TransactionNo: '107000000002' }).expect(200)).body.RspCode,
    ).toBe('00');
    expect(
      (await ipn(old.paymentUrl, { vnp_TransactionNo: '107000000002' }).expect(200)).body.RspCode,
    ).toBe('02');
    const fresh = (await post().expect(201)).body as CreateTopUpResponse;
    expect(fresh.topUpId).not.toBe(old.topUpId);
    expect(fresh.amount).toBe(10_000);
  });
});
