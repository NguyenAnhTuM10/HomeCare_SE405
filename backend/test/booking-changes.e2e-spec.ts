import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { signVnpParams } from '@homecare/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppConfig } from '../src/common/config/app-config';
import { PrismaService } from '../src/common/prisma/prisma.service';
import type { BookingStatus } from '../src/generated/prisma/client';
import { BookingTransitionService } from '../src/modules/booking';
import { TokenService } from '../src/modules/identity';
import { MockVnpayProvider } from '../src/modules/payments/provider/mock-vnpay.provider';
import { EarningService } from '../src/modules/payments/service/earning.service';

const HOUR = 60 * 60_000;
const later = (hours: number) => new Date(Date.now() + hours * HOUR);

describe('Booking changes (HC-71)', () => {
  let app: NestExpressApplication;
  let db: PrismaService;
  let serviceId: string;
  let customerId: string;
  let customerToken: string;
  let otherCustomerToken: string;

  const actor = async (role: 'CUSTOMER' | 'TECHNICIAN' | 'ADMIN') => {
    const user = await db.user.create({
      data: {
        email: `${randomUUID()}@test.local`,
        fullName: 'Booking change actor',
        passwordHash: 'unused',
        role,
        ...(role === 'TECHNICIAN'
          ? { technicianProfile: { create: { skills: ['CLEANING'], isOnline: true } } }
          : {}),
      },
    });
    const token = await app.get(TokenService).signAccessToken({ id: user.id, role }, randomUUID());
    return { id: user.id, token };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    db = app.get(PrismaService);
    const service = await db.service.create({
      data: {
        code: 'HC71-CLEAN',
        domain: 'CLEANING',
        title: 'Cleaning',
        description: 'Booking change fixture',
        basePrice: 100_000,
        durationMin: 60,
      },
    });
    serviceId = service.id;
    const customer = await actor('CUSTOMER');
    customerId = customer.id;
    customerToken = customer.token;
    otherCustomerToken = (await actor('CUSTOMER')).token;
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer() as Server);

  const booking = (
    status: BookingStatus,
    scheduledStart: Date,
    technicianId: string | null = null,
    voucherCode: string | null = null,
  ) =>
    db.booking.create({
      data: {
        code: randomUUID(),
        customerId,
        serviceId,
        technicianId,
        status,
        scheduledStart,
        scheduledEnd: new Date(scheduledStart.getTime() + 1.5 * HOUR),
        addressSnapshot: { line: 'Booking address' },
        lat: 10.77,
        lng: 106.7,
        subtotal: 100_000,
        discount: voucherCode ? 10_000 : 0,
        total: voucherCode ? 90_000 : 100_000,
        voucherCode,
      },
    });

  const post = (path: string, token?: string, key: string = randomUUID()) => {
    const call = http().post(`/api/v1/${path}`).set('Idempotency-Key', key);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };

  it('HC-101 rejects IDOR, wrong role, unpaid, unfinished and duplicate reviews', async () => {
    const tech = await actor('TECHNICIAN');
    const a = await booking('COMPLETED', later(-6), tech.id);
    const b = await booking('WORK_DONE', later(-3), tech.id);
    const review = (id: string, token = customerToken, stars = 3) =>
      post(`bookings/${id}/review`, token).send({ stars, comment: '  Tốt  ' });
    await post(`bookings/${a.id}/review`).send({ stars: 3 }).expect(401);
    const invalid = await post(`bookings/${a.id}/review`, customerToken)
      .send({ stars: 4, technicianId: tech.id })
      .expect(400);
    expect(invalid.body.code).toBe('VALIDATION_FAILED');
    expect((await review(a.id, otherCustomerToken).expect(404)).body.code).toBe('NOT_FOUND');
    await review(a.id, tech.token).expect(403);
    await review(a.id).expect(409);
    await db.booking.updateMany({
      where: { id: { in: [a.id, b.id] } },
      data: { paymentStatus: 'PAID' },
    });
    await review(b.id).expect(409);
    await db.booking.update({ where: { id: b.id }, data: { status: 'COMPLETED' } });
    const details = {
      checklist: { scope: true, result: false, cleanup: true },
      punctuality: 1,
      quality: 2,
      attitude: 3,
    };
    const results = await Promise.all([
      review(a.id),
      review(a.id),
      post(`bookings/${b.id}/review`, customerToken).send({ stars: 5, details }),
    ]);
    expect(results[2].body).toEqual({ stars: 5, details });
    const updated = await http()
      .get(`/api/v1/bookings/${b.id}`)
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(200);
    expect(updated.body.review).toEqual({ stars: 5, details });
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 409]);
    await review(a.id).expect(409);
    expect(
      await db.technicianProfile.findUniqueOrThrow({ where: { userId: tech.id } }),
    ).toMatchObject({ rating: 4 });
    const detail = await http()
      .get(`/api/v1/bookings/${a.id}`)
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(200);
    expect(detail.body.review).toEqual({ stars: 3, comment: 'Tốt' });
    expect(
      await db.auditLog.count({ where: { entityId: a.id, action: 'booking.review_submitted' } }),
    ).toBe(1);
    expect(await db.bookingReview.findUniqueOrThrow({ where: { bookingId: a.id } })).toMatchObject({
      stars: 3,
      comment: 'Tốt',
    });
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: a.id, type: 'booking.review_submitted' },
      }),
    ).toBe(1);
  });

  const cancelPath = (id: string) => `bookings/${id}/cancel`;
  const reschedulePath = (id: string) => `bookings/${id}/reschedule`;
  const noShowPath = (id: string) => `technician/jobs/${id}/no-show`;
  const status = (id: string, token: string, body: object) =>
    http()
      .put(`/api/v1/technician/jobs/${id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const feeEvents = (bookingId: string) =>
    db.outboxEvent.findMany({
      where: { aggregateId: bookingId, type: 'booking.cancellation_fee_assessed' },
    });

  const offer = (bookingId: string, technicianId: string) =>
    db.dispatchOffer.create({ data: { bookingId, technicianId, expiresAt: later(1) } });

  const voucher = () =>
    db.voucher.create({
      data: {
        code: randomUUID(),
        discountType: 'FIXED',
        value: 10_000,
        startsAt: later(-1),
        endsAt: later(24),
        usedCount: 1,
      },
    });

  const chat = (bookingId: string, token: string) =>
    post(`chats/${bookingId}/messages`, token)
      .send({ body: 'I have arrived and am waiting at the door.' })
      .expect(201);

  it('requires authentication, the proper role, ownership and strict validated inputs', async () => {
    const technician = await actor('TECHNICIAN');
    const outsider = await actor('TECHNICIAN');
    const row = await booking('ASSIGNED', later(4), technician.id);
    const cases = [
      {
        path: cancelPath(row.id),
        owner: customerToken,
        other: otherCustomerToken,
        wrongRole: technician.token,
        body: {},
        invalid: { amount: 1 },
      },
      {
        path: reschedulePath(row.id),
        owner: customerToken,
        other: otherCustomerToken,
        wrongRole: technician.token,
        body: { scheduledStart: later(5).toISOString() },
        invalid: { scheduledStart: '2027-01-01T12:30:00' },
      },
      {
        path: noShowPath(row.id),
        owner: technician.token,
        other: outsider.token,
        wrongRole: customerToken,
        body: {},
        invalid: { contactedCustomer: true },
      },
    ];
    for (const { path, owner, other, wrongRole, body, invalid } of cases) {
      await post(path).send(body).expect(401);
      await post(path, wrongRole).send(body).expect(403);
      expect((await post(path, other).send(body).expect(404)).body.code).toBe('NOT_FOUND');
      expect((await post(path, owner).send(invalid).expect(400)).body.code).toBe(
        'VALIDATION_FAILED',
      );
      const missingKey = await http()
        .post(`/api/v1/${path}`)
        .set('Authorization', `Bearer ${owner}`)
        .send(body)
        .expect(400);
      expect(missingKey.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    }
  });

  it('cancels a booking for free before departure and expires its active offer', async () => {
    const technician = await actor('TECHNICIAN');
    const row = await booking('PENDING_DISPATCH', later(4));
    const pending = await offer(row.id, technician.id);
    const response = await post(cancelPath(row.id), customerToken).send({}).expect(200);
    expect(response.body).toEqual({
      bookingId: row.id,
      status: 'CANCELLED',
      version: 1,
      cancellationFee: { amount: 0, technicianShare: 0, platformShare: 0 },
    });
    await expect(
      db.dispatchOffer.findUniqueOrThrow({ where: { id: pending.id } }),
    ).resolves.toMatchObject({ status: 'EXPIRED', respondedAt: expect.any(Date) });
    await status(row.id, technician.token, { to: 'ASSIGNED' }).expect(409);
    await expect(feeEvents(row.id)).resolves.toHaveLength(0);
  });

  it('assesses and records one late fee across concurrent requests and key replay', async () => {
    const technician = await actor('TECHNICIAN');
    const row = await booking('EN_ROUTE', later(2.5), technician.id);
    const keys = [randomUUID(), randomUUID()];
    const send = (key: string) =>
      post(cancelPath(row.id), customerToken, key).send({ reason: '  Change of plans  ' });
    const responses = await Promise.all(keys.map(send));
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 400]);
    const winner = responses.findIndex(({ status }) => status === 200);
    expect(responses[1 - winner].body.code).toBe('BOOKING_INVALID_TRANSITION');
    const amount = app.get(AppConfig).get('BOOKING_LATE_CANCELLATION_FEE_VND');
    const technicianShare = Math.round(amount * 0.8);
    const fee = { amount, technicianShare, platformShare: amount - technicianShare };
    expect(responses[winner].body).toEqual({
      bookingId: row.id,
      status: 'CANCELLED',
      version: 1,
      cancellationFee: fee,
    });
    const replay = await send(keys[winner]).expect(200).expect('Idempotent-Replayed', 'true');
    expect(replay.body).toEqual(responses[winner].body);
    await expect(feeEvents(row.id)).resolves.toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({
          bookingId: row.id,
          customerId,
          technicianId: technician.id,
          ...fee,
          reasonCode: 'CUSTOMER_CHANGED_MIND',
          assessedAt: expect.any(String),
        }),
      }),
    ]);
    await expect(db.customerDebt.findMany({ where: { bookingId: row.id } })).resolves.toEqual([
      expect.objectContaining({
        customerId,
        technicianId: technician.id,
        kind: 'LATE_CANCELLATION',
        amount,
        technicianShare,
        status: 'OPEN',
      }),
    ]);
    const where = { bookingId: row.id, to: 'CANCELLED' as const };
    await expect(db.bookingStatusHistory.findMany({ where })).resolves.toEqual([
      expect.objectContaining({
        reason: 'Change of plans',
        metadata: expect.objectContaining({ cancellationFee: fee }),
      }),
    ]);
    await expect(
      db.auditLog.count({ where: { entityId: row.id, action: 'booking.status_changed' } }),
    ).resolves.toBe(1);
    await expect(
      db.outboxEvent.count({ where: { aggregateId: row.id, type: 'booking.status_changed' } }),
    ).resolves.toBe(1);
    const debt = await db.customerDebt.findFirstOrThrow({ where: { bookingId: row.id } });
    const checkout = await post(`payments/debts/${debt.id}/checkout`, customerToken)
      .send({ returnTo: 'MOBILE' })
      .expect(201);
    const url = new URL(checkout.body.paymentUrl as string);
    const callback = {
      vnp_TmnCode: url.searchParams.get('vnp_TmnCode')!,
      vnp_TxnRef: url.searchParams.get('vnp_TxnRef')!,
      vnp_Amount: url.searchParams.get('vnp_Amount')!,
      vnp_OrderInfo: url.searchParams.get('vnp_OrderInfo')!,
      vnp_PayDate: '20261212000000',
      vnp_TransactionNo: '106000002',
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_BankCode: 'NCB',
      vnp_CardType: 'ATM',
    };
    const signed = {
      ...callback,
      vnp_SecureHash: signVnpParams(callback, app.get(AppConfig).get('VNPAY_HASH_SECRET')),
    };
    expect(
      (
        await http()
          .get('/api/v1/payments/vnpay/ipn')
          .query(new URLSearchParams(signed).toString())
          .expect(200)
      ).body.RspCode,
    ).toBe('00');
    expect((await db.customerDebt.findUniqueOrThrow({ where: { id: debt.id } })).status).toBe(
      'PAID',
    );
    expect((await db.booking.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      'CANCELLED',
    );
    expect(
      await db.outboxEvent.count({
        where: { type: 'payment.cancellation_fee_confirmed', aggregateId: checkout.body.paymentId },
      }),
    ).toBe(1);

    // A refund may arrive before the worker credits the cancellation fee.
    const admin = await actor('ADMIN');
    const gateway = jest.spyOn(app.get(MockVnpayProvider), 'refund').mockResolvedValue('accepted');
    try {
      const refund = (value: number) =>
        post('payments/refunds', admin.token)
          .send({ bookingId: row.id, amount: value, reason: 'Cancellation fee refund' })
          .expect(201);
      const first = Math.floor(amount / 2);
      await refund(first);
      const payment = await db.payment.findUniqueOrThrow({
        where: { id: checkout.body.paymentId },
      });
      await app.get(EarningService).recordCancellationFee({
        bookingId: row.id,
        technicianId: technician.id,
        paymentId: payment.id,
        amount,
        technicianShare,
        paidAt: payment.paidAt!.toISOString(),
      });
      await refund(amount - first);
      const entries = await db.technicianLedgerEntry.findMany({ where: { bookingId: row.id } });
      expect(entries.filter((entry) => entry.kind === 'CANCELLATION_FEE')).toHaveLength(1);
      expect(entries.filter((entry) => entry.kind === 'REFUND_RECOVERY')).toHaveLength(2);
      expect(entries).toHaveLength(3);
      expect(entries.every((entry) => entry.status === 'AVAILABLE')).toBe(true);
      expect(entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(0);
    } finally {
      gateway.mockRestore();
    }
  });

  it('releases a voucher once for an unsuccessful dispatch and never charges the customer', async () => {
    const reserved = await voucher();
    const row = await booking('PENDING_DISPATCH', later(1), null, reserved.code);
    const transitions = app.get(BookingTransitionService);
    const abort = () =>
      transitions.transition(
        row.id,
        'CANCELLED',
        { kind: 'SYSTEM' },
        { cancelReasonCode: 'NO_TECHNICIAN' },
      );
    await expect(abort()).resolves.toMatchObject({
      status: 'CANCELLED',
      cancelReasonCode: 'NO_TECHNICIAN',
    });
    await expect(abort()).rejects.toMatchObject({ code: 'BOOKING_INVALID_TRANSITION' });
    await expect(
      db.voucher.findUniqueOrThrow({ where: { id: reserved.id } }),
    ).resolves.toMatchObject({ usedCount: 0 });
    await expect(feeEvents(row.id)).resolves.toHaveLength(0);
  });

  it('checks both time windows and the departure state', async () => {
    const technician = await actor('TECHNICIAN');
    const early = await booking('ASSIGNED', later(4), technician.id);
    const tooSoon = await booking('PENDING_DISPATCH', later(1));
    const departed = await booking('EN_ROUTE', later(2.25), technician.id);
    const move = (id: string, hours: number) =>
      post(reschedulePath(id), customerToken).send({ scheduledStart: later(hours).toISOString() });

    expect((await move(early.id, 1).expect(400)).body.code).toBe('BOOKING_TIME_INVALID');
    expect((await move(early.id, 31 * 24).expect(400)).body.code).toBe('BOOKING_TIME_INVALID');
    expect((await move(tooSoon.id, 5).expect(409)).body.code).toBe('BOOKING_GUARD_FAILED');
    expect((await move(departed.id, 5).expect(400)).body.code).toBe('BOOKING_INVALID_TRANSITION');
  });

  it('keeps the assignment, original duration, price, address and voucher when the proposed slot is free', async () => {
    const technician = await actor('TECHNICIAN');
    const reserved = await voucher();
    const row = await booking('ASSIGNED', later(4), technician.id, reserved.code);
    // The requested slot overlaps this booking's former slot. It still fits before the next job.
    const start = new Date(row.scheduledStart.getTime() + HOUR);
    const nextStart = new Date(start.getTime() + 1.5 * HOUR);
    await booking('ASSIGNED', nextStart, technician.id);
    const key = randomUUID();
    const move = () =>
      post(reschedulePath(row.id), customerToken, key).send({
        scheduledStart: start.toISOString(),
      });
    const response = await move().expect(200);
    expect(response.body).toEqual({
      bookingId: row.id,
      version: 1,
      status: 'ASSIGNED',
      scheduledStart: start.toISOString(),
      scheduledEnd: nextStart.toISOString(),
    });
    await move().expect(200).expect('Idempotent-Replayed', 'true');
    await expect(db.booking.findUniqueOrThrow({ where: { id: row.id } })).resolves.toMatchObject({
      code: row.code,
      serviceId,
      technicianId: technician.id,
      total: row.total,
      discount: row.discount,
      voucherCode: row.voucherCode,
      addressSnapshot: row.addressSnapshot,
    });
    await expect(
      db.voucher.findUniqueOrThrow({ where: { id: reserved.id } }),
    ).resolves.toMatchObject({ usedCount: 1 });
    await expect(db.outboxEvent.findMany({ where: { aggregateId: row.id } })).resolves.toEqual([
      expect.objectContaining({
        type: 'booking.rescheduled',
        payload: expect.objectContaining({
          version: 1,
          previousTechnicianId: technician.id,
          technicianId: technician.id,
          previousScheduledStart: row.scheduledStart.toISOString(),
          scheduledStart: start.toISOString(),
          redispatchRequired: false,
        }),
      }),
    ]);
  });

  it('invalidates the old offer on a pending booking when the booked time changes', async () => {
    const technician = await actor('TECHNICIAN');
    const row = await booking('PENDING_DISPATCH', later(4));
    const pending = await offer(row.id, technician.id);

    const unchanged = await post(reschedulePath(row.id), customerToken)
      .send({ scheduledStart: row.scheduledStart.toISOString() })
      .expect(200);
    expect(unchanged.body).toMatchObject({ status: 'PENDING_DISPATCH', version: 0 });
    await expect(
      db.dispatchOffer.findUniqueOrThrow({ where: { id: pending.id } }),
    ).resolves.toMatchObject({ status: 'PENDING' });
    await expect(db.outboxEvent.count({ where: { aggregateId: row.id } })).resolves.toBe(0);

    await post(reschedulePath(row.id), customerToken)
      .send({ scheduledStart: later(8).toISOString() })
      .expect(200);
    await status(row.id, technician.token, { to: 'ASSIGNED' }).expect(409);
    await expect(db.outboxEvent.findMany({ where: { aggregateId: row.id } })).resolves.toEqual([
      expect.objectContaining({
        type: 'booking.rescheduled',
        payload: expect.objectContaining({ version: 1, redispatchRequired: true }),
      }),
    ]);
  });

  it('clears a busy technician and permits a fresh offer at the new time', async () => {
    const technician = await actor('TECHNICIAN');
    const replacement = await actor('TECHNICIAN');
    const row = await booking('ASSIGNED', later(4), technician.id);
    const busy = await booking('ASSIGNED', later(7), technician.id);
    const pending = await offer(row.id, replacement.id);
    const response = await post(reschedulePath(row.id), customerToken)
      .send({ scheduledStart: busy.scheduledStart.toISOString() })
      .expect(200);
    expect(response.body).toMatchObject({ version: 1, status: 'PENDING_DISPATCH' });
    await expect(
      db.dispatchOffer.findUniqueOrThrow({ where: { id: pending.id } }),
    ).resolves.toMatchObject({ status: 'EXPIRED' });
    await status(row.id, replacement.token, { to: 'ASSIGNED' }).expect(409);
    await expect(
      db.outboxEvent.findFirstOrThrow({
        where: { aggregateId: row.id, type: 'booking.rescheduled' },
      }),
    ).resolves.toMatchObject({
      payload: {
        previousTechnicianId: technician.id,
        technicianId: null,
        version: 1,
        redispatchRequired: true,
      },
    });
    await offer(row.id, replacement.id);
    expect(
      (await status(row.id, replacement.token, { to: 'ASSIGNED' }).expect(200)).body,
    ).toMatchObject({ version: 2, status: 'ASSIGNED' });
  });

  it('prevents one technician accepting an overlapping slot while a reschedule claims it', async () => {
    const technician = await actor('TECHNICIAN');
    const assigned = await booking('ASSIGNED', later(4), technician.id);
    const pending = await booking('PENDING_DISPATCH', later(8));
    const pendingOffer = await offer(pending.id, technician.id);
    const [move, accept] = await Promise.all([
      post(reschedulePath(assigned.id), customerToken).send({
        scheduledStart: pending.scheduledStart.toISOString(),
      }),
      status(pending.id, technician.token, { to: 'ASSIGNED' }),
    ]);
    expect(move.status).toBe(200);
    const related = await db.booking.findMany({
      where: { id: { in: [pending.id, assigned.id] }, technicianId: technician.id },
    });
    expect(related).toHaveLength(1);
    if (accept.status === 200) {
      expect(related[0].id).toBe(pending.id);
      expect(move.body.status).toBe('PENDING_DISPATCH');
    } else {
      expect(accept.status).toBe(409);
      expect(accept.body.code).toBe('BOOKING_GUARD_FAILED');
      expect(related[0].id).toBe(assigned.id);
      await expect(
        db.dispatchOffer.findUniqueOrThrow({ where: { id: pendingOffer.id } }),
      ).resolves.toMatchObject({ status: 'PENDING' });
    }
  });

  it('rejects no-show before arrival as an invalid state on both technician routes', async () => {
    const technician = await actor('TECHNICIAN');
    const assigned = await booking('ASSIGNED', later(4), technician.id);
    const enRoute = await booking('EN_ROUTE', later(1), technician.id);
    const report = await post(noShowPath(assigned.id), technician.token).send({}).expect(400);
    expect(report.body.code).toBe('BOOKING_INVALID_TRANSITION');
    const update = await status(enRoute.id, technician.token, {
      to: 'CANCELLED',
      cancelReasonCode: 'CUSTOMER_NO_SHOW',
    }).expect(400);
    expect(update.body.code).toBe('BOOKING_INVALID_TRANSITION');
  });

  it('enforces the wait and contact evidence for both technician routes and charges once', async () => {
    const technician = await actor('TECHNICIAN');
    const row = await booking('EN_ROUTE', later(1), technician.id);
    const different = await booking('ASSIGNED', later(4), technician.id);
    const noShow = { to: 'CANCELLED', cancelReasonCode: 'CUSTOMER_NO_SHOW' };
    const key = randomUUID();
    const report = () =>
      post(noShowPath(row.id), technician.token, key).send({ reason: 'No answer' });
    const stale = await chat(row.id, technician.token);
    await db.chatMessage.update({ where: { id: stale.body.id }, data: { createdAt: later(-1) } });
    await chat(different.id, technician.token);
    await app.get(BookingTransitionService).transition(row.id, 'ARRIVED', { kind: 'SYSTEM' }, {});
    await chat(row.id, customerToken);
    const immediateContact = await chat(row.id, technician.token);
    expect((await status(row.id, technician.token, noShow).expect(409)).body.code).toBe(
      'BOOKING_GUARD_FAILED',
    );
    await db.chatMessage.update({
      where: { id: immediateContact.body.id },
      data: { createdAt: later(-1) },
    });

    const arrival = await db.bookingStatusHistory.findFirstOrThrow({
      where: { bookingId: row.id, to: 'ARRIVED' },
    });
    await db.bookingStatusHistory.update({
      where: { id: arrival.id },
      data: { createdAt: later(-0.3) },
    });
    expect((await report().expect(409)).body.code).toBe('BOOKING_GUARD_FAILED');
    const contact = await chat(row.id, technician.token);
    const success = await report().expect(200);
    expect(success.body).toMatchObject({ bookingId: row.id, status: 'CANCELLED', version: 2 });
    await report().expect(200).expect('Idempotent-Replayed', 'true');
    await status(row.id, technician.token, noShow).expect(400);
    await expect(feeEvents(row.id)).resolves.toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({
          reasonCode: 'CUSTOMER_NO_SHOW',
          technicianId: technician.id,
        }),
      }),
    ]);
    await expect(db.customerDebt.findMany({ where: { bookingId: row.id } })).resolves.toEqual([
      expect.objectContaining({
        customerId,
        technicianId: technician.id,
        kind: 'LATE_CANCELLATION',
        status: 'OPEN',
      }),
    ]);
    await expect(
      db.bookingStatusHistory.findFirstOrThrow({ where: { bookingId: row.id, to: 'CANCELLED' } }),
    ).resolves.toMatchObject({
      metadata: {
        cancelledAfterArrival: true,
        arrivalId: arrival.id,
        contactMessageId: contact.body.id,
      },
    });
  });
});
