import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type {
  AdminPage,
  AdminPaymentEventItem,
  AdminPaymentItem,
  AdminLedgerItem,
  AdminWeeklyPayouts,
} from '@homecare/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';

const API = '/api/v1';

describe('Admin reconciliation (e2e, HC-61)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let adminToken: string;
  let customerToken: string;
  let technicianToken: string;
  let bookingId: string;
  let paymentId: string;
  let refundId: string;
  let techWithBalance: { id: string; token: string };
  let techOnlyHeld: { id: string; token: string };

  const seedActor = async (
    role: 'ADMIN' | 'CUSTOMER' | 'TECHNICIAN',
    fullName: string,
    code?: string,
  ) => {
    const { id } = await prisma.user.create({
      data: {
        email: `reconcile-${randomUUID()}@homecare.test`,
        fullName,
        role,
        technicianCode: code,
        passwordHash: 'not-used',
      },
    });
    if (role === 'TECHNICIAN') {
      await prisma.technicianProfile.create({
        data: { userId: id, skills: ['CLEANING'], serviceAreas: [] },
      });
    }
    const token = await app.get(TokenService).signAccessToken({ id, role }, randomUUID());
    return { id, token };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);

    adminToken = (await seedActor('ADMIN', 'Admin Đối Soát')).token;
    const customer = await seedActor('CUSTOMER', 'Khách Đối Soát');
    customerToken = customer.token;
    const tech = await seedActor('TECHNICIAN', 'KTV Đối Soát', 'TECH-901');
    technicianToken = tech.token;
    techWithBalance = await seedActor('TECHNICIAN', 'KTV Có Số Dư', 'TECH-902');
    techOnlyHeld = await seedActor('TECHNICIAN', 'KTV Chỉ Bị Giữ', 'TECH-903');

    const service = await prisma.service.create({
      data: {
        code: `reconcile-${randomUUID()}`,
        domain: 'CLEANING',
        title: 'Dịch vụ đối soát',
        description: '',
        basePrice: 200_000,
        durationMin: 60,
      },
    });
    const start = new Date(Date.now() - 3_600_000);
    const booking = await prisma.booking.create({
      data: {
        code: `BK-RC-${randomUUID().slice(0, 8)}`,
        customerId: customer.id,
        serviceId: service.id,
        addressSnapshot: {
          label: 'Nhà',
          line1: '1 Đường Test',
          district: 'Quận 1',
          city: 'TP.HCM',
        },
        lat: 10.77,
        lng: 106.7,
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + 3_600_000),
        subtotal: 200_000,
        total: 200_000,
      },
    });
    bookingId = booking.id;
    const payment = await prisma.payment.create({
      data: {
        bookingId,
        amount: 200_000,
        method: 'GATEWAY',
        provider: 'mock-vnpay',
        status: 'SUCCEEDED',
        txnRef: `RC-${randomUUID()}`,
        paidAt: new Date(),
        expiresAt: new Date(Date.now() + 900_000),
      },
    });
    paymentId = payment.id;
    await prisma.paymentEvent.create({
      data: {
        paymentId,
        provider: 'mock-vnpay',
        kind: 'ipn',
        payload: { vnp_ResponseCode: '00' },
        signatureValid: true,
      },
    });
    await prisma.paymentEvent.create({
      data: {
        provider: 'mock-vnpay',
        kind: 'ipn',
        payload: { vnp_ResponseCode: '00', vnp_SecureHash: 'bad' },
        signatureValid: false,
      },
    });
    const refund = await prisma.refund.create({
      data: { paymentId, amount: 50_000, reason: 'Khách báo lỗi', status: 'PENDING' },
    });
    refundId = refund.id;

    const now = new Date();
    await prisma.technicianLedgerEntry.createMany({
      data: [
        {
          technicianId: techWithBalance.id,
          bookingId,
          paymentId,
          kind: 'EARNING',
          amount: 300_000,
          status: 'AVAILABLE',
          availableAt: now,
          releasedAt: now,
          sourceKey: `rc-avail-${randomUUID()}`,
        },
        {
          technicianId: techWithBalance.id,
          kind: 'EARNING',
          amount: 70_000,
          status: 'PENDING',
          availableAt: now,
          sourceKey: `rc-pending-${randomUUID()}`,
        },
        {
          technicianId: techWithBalance.id,
          kind: 'EARNING',
          amount: 40_000,
          status: 'HELD',
          availableAt: now,
          sourceKey: `rc-held-${randomUUID()}`,
        },
        {
          technicianId: techOnlyHeld.id,
          kind: 'EARNING',
          amount: 90_000,
          status: 'HELD',
          availableAt: now,
          sourceKey: `rc-only-held-${randomUUID()}`,
        },
        {
          technicianId: techOnlyHeld.id,
          kind: 'EARNING',
          amount: 60_000,
          status: 'PENDING',
          availableAt: now,
          sourceKey: `rc-only-pending-${randomUUID()}`,
        },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  it('requires admin and rejects unknown query fields', async () => {
    const routes = ['payments', 'payment-events', 'refunds', 'ledger', 'payouts'];
    for (const route of routes) {
      await request(http).get(`${API}/payments/admin/${route}`).expect(401);
      await request(http)
        .get(`${API}/payments/admin/${route}`)
        .set(auth(customerToken))
        .expect(403);
      await request(http)
        .get(`${API}/payments/admin/${route}`)
        .set(auth(technicianToken))
        .expect(403);
    }
    await request(http)
      .get(`${API}/payments/admin/payments?amount=1`)
      .set(auth(adminToken))
      .expect(400);
    await request(http)
      .get(`${API}/payments/admin/payment-events?signatureValid=maybe`)
      .set(auth(adminToken))
      .expect(400);
  });

  it('lists payments and shows invalid-signature IPN events', async () => {
    const payments = await request(http)
      .get(`${API}/payments/admin/payments?status=SUCCEEDED&method=GATEWAY`)
      .set(auth(adminToken))
      .expect(200);
    const page = payments.body as AdminPage<AdminPaymentItem>;
    expect(page.items.some((item) => item.id === paymentId && item.amount === 200_000)).toBe(true);
    expect(page.total).toBeGreaterThanOrEqual(1);

    const invalid = await request(http)
      .get(`${API}/payments/admin/payment-events?signatureValid=false`)
      .set(auth(adminToken))
      .expect(200);
    const events = invalid.body as AdminPage<AdminPaymentEventItem>;
    expect(events.items.length).toBeGreaterThanOrEqual(1);
    expect(events.items.every((event) => event.signatureValid === false)).toBe(true);
    expect(events.items.some((event) => event.paymentId === null)).toBe(true);
  });

  it('lists refunds with reason and ledger entries with technician display data', async () => {
    const refunds = await request(http)
      .get(`${API}/payments/admin/refunds?status=PENDING`)
      .set(auth(adminToken))
      .expect(200);
    expect((refunds.body as { items: Array<{ id: string; reason: string }> }).items).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: refundId, reason: 'Khách báo lỗi' })]),
    );

    const held = await request(http)
      .get(`${API}/payments/admin/ledger?status=HELD&technicianId=${techOnlyHeld.id}`)
      .set(auth(adminToken))
      .expect(200);
    const ledger = held.body as AdminPage<AdminLedgerItem>;
    expect(ledger.total).toBe(1);
    expect(ledger.items[0]).toMatchObject({
      technicianName: 'KTV Chỉ Bị Giữ',
      technicianCode: 'TECH-903',
      status: 'HELD',
      amount: 90_000,
    });
  });

  it('pays only positive available balance, never pending or held entries', async () => {
    const before = await request(http)
      .get(`${API}/payments/admin/payouts`)
      .set(auth(adminToken))
      .expect(200);
    const payouts = before.body as AdminWeeklyPayouts;
    const eligible = payouts.eligible.find((item) => item.technicianId === techWithBalance.id);
    expect(eligible).toMatchObject({
      amount: 300_000,
      technicianName: 'KTV Có Số Dư',
      technicianCode: 'TECH-902',
    });
    expect(payouts.eligible.some((item) => item.technicianId === techOnlyHeld.id)).toBe(false);

    await request(http)
      .post(`${API}/payments/payouts/${techWithBalance.id}/transferred`)
      .set(auth(adminToken))
      .set('Idempotency-Key', randomUUID())
      .send({ weekStart: payouts.weekStart, balanceRevision: eligible!.balanceRevision })
      .expect(201);

    const after = await request(http)
      .get(`${API}/payments/admin/payouts`)
      .set(auth(adminToken))
      .expect(200);
    const updated = after.body as AdminWeeklyPayouts;
    expect(updated.eligible.some((item) => item.technicianId === techWithBalance.id)).toBe(false);
    expect(updated.transferred).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          technicianId: techWithBalance.id,
          amount: 300_000,
          technicianName: 'KTV Có Số Dư',
        }),
      ]),
    );
    const audit = await prisma.auditLog.findMany({
      where: { action: 'ledger.payout_transferred', actorRole: 'ADMIN' },
    });
    expect(audit.length).toBeGreaterThanOrEqual(1);
  });
});
