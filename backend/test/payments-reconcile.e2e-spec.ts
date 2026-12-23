/**
 * E2E HC-128: Jest gọi API thật và lượt quét của worker trên PostgreSQL.
 * Chỉ thay kết quả QueryDR để kiểm PAY-7, sổ cái ADR-0009 và quyền xem sai lệch.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import {
  ErrorCode,
  paymentMismatchSchema,
  paymentSucceededSchema,
  signVnpParams,
  type UserRole,
} from '@homecare/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppConfig } from '../src/common/config/app-config';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';
import { MockVnpayProvider } from '../src/modules/payments/provider/mock-vnpay.provider';
import type { GatewayQueryResult } from '../src/modules/payments/provider/payment-provider';
import { EarningService } from '../src/modules/payments/service/earning.service';
import { PaymentReconcileService } from '../src/modules/payments/service/payment-reconcile.service';

const path = '/api/v1/payments';
const amount = 215_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
let transactionNo = 128_000_000;

describe('Reconciliation (HC-128)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let serviceId: string;
  let customer: { id: string; token: string };
  let technician: typeof customer;
  let admin: typeof customer;
  let slot = 60;

  const actor = async (role: UserRole) => {
    const { id } = await prisma.user.create({
      data: {
        role,
        email: `hc128-${randomUUID()}@example.com`,
        fullName: 'HC128',
        passwordHash: 'unused',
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
    customer = await actor('CUSTOMER');
    technician = await actor('TECHNICIAN');
    admin = await actor('ADMIN');
    await prisma.technicianProfile.create({
      data: { userId: technician.id, skills: ['CLEANING'], serviceAreas: [] },
    });
    const service = await prisma.service.create({
      data: {
        code: `hc128-${randomUUID()}`,
        domain: 'CLEANING',
        title: 'Vệ sinh',
        description: 'Đối soát',
        durationMin: 60,
        basePrice: 200_000,
      },
    });
    serviceId = service.id;
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    await app?.close();
  });

  // Tạo nhiều lượt của cùng lịch, kể cả khi job hết hạn chưa chạy (PAY-7).
  const booking = (status: 'WORK_DONE' | 'CANCELLED' = 'WORK_DONE') => {
    slot += 120;
    return prisma.booking.create({
      data: {
        code: `HC128-${randomUUID()}`,
        customerId: customer.id,
        technicianId: technician.id,
        serviceId,
        addressSnapshot: {},
        lat: 10.78,
        lng: 106.7,
        scheduledStart: ago(slot + 60),
        scheduledEnd: ago(slot),
        subtotal: 200_000,
        platformFee: 15_000,
        total: amount,
        status,
        paymentStatus: 'UNPAID',
      },
    });
  };
  const attempt = (minutes = 20) => ({
    provider: 'mock-vnpay',
    txnRef: randomBytes(12).toString('hex').toUpperCase(),
    createdAt: ago(minutes),
    expiresAt: ago(minutes - 15),
    amount,
  });
  const payment = (bookingId: string, status: 'PENDING' | 'EXPIRED' = 'EXPIRED') =>
    prisma.payment.create({ data: { ...attempt(), bookingId, status, method: 'GATEWAY' } });

  // IPN và return dùng đúng cùng query để kiểm phát lại kết quả đã ký.
  const callback = (txnRef: string, number: string, overrides: Record<string, string> = {}) => {
    const config = app.get(AppConfig);
    const params = {
      vnp_TmnCode: config.get('VNPAY_TMN_CODE'),
      vnp_TxnRef: txnRef,
      vnp_TransactionNo: number,
      vnp_Amount: String(amount * 100),
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      ...overrides,
    };
    return { ...params, vnp_SecureHash: signVnpParams(params, config.get('VNPAY_HASH_SECRET')) };
  };
  const ipn = async (txnRef: string, number: string, overrides: Record<string, string> = {}) => {
    const result = await request(http)
      .get(`${path}/vnpay/ipn`)
      .query(callback(txnRef, number, overrides))
      .expect(200);
    return result.body.RspCode;
  };

  // Phát lại mọi sự kiện thành công như relay ADR-0009, kiểm cả tiền mặt ghi sổ ngay.
  const assertCompletedOnce = async (bookingId: string) => {
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } })).toMatchObject({
      paymentStatus: 'PAID',
      status: 'COMPLETED',
    });
    expect(await prisma.bookingStatusHistory.count({ where: { bookingId, to: 'COMPLETED' } })).toBe(
      1,
    );
    const successful = await prisma.payment.findMany({ where: { bookingId, status: 'SUCCEEDED' } });
    expect(successful).toHaveLength(1);
    const { id, method } = successful[0];
    const events = await prisma.outboxEvent.findMany({
      where: {
        aggregateId: id,
        type: method === 'CASH' ? 'payment.cash_confirmed' : 'payment.succeeded',
      },
    });
    expect(events).toHaveLength(1);
    if (method === 'GATEWAY') {
      expect(
        await prisma.auditLog.count({ where: { entityId: id, action: 'payment.succeeded' } }),
      ).toBe(1);
      const payload = paymentSucceededSchema.parse(events[0].payload);
      await app.get(EarningService).recordPayment(payload);
      await app.get(EarningService).recordPayment(payload);
    }
    expect(await prisma.technicianLedgerEntry.findMany({ where: { bookingId } })).toMatchObject([
      { paymentId: id },
    ]);
  };

  const assertDouble = async (target: { id: string; txnRef: string }) => {
    const number = String(++transactionNo);
    expect(await ipn(target.txnRef, number)).toBe('02');
    expect(await ipn(target.txnRef, number)).toBe('02');
    const mismatches = await prisma.paymentMismatch.findMany({ where: { targetId: target.id } });
    expect(Number(mismatches[0]?.receivedAmount)).toBe(amount);
    expect(mismatches).toMatchObject([
      {
        kind: 'DOUBLE_PAYMENT',
        providerTransactionNo: number,
        expectedAmount: amount,
        source: 'ipn',
      },
    ]);
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({
      status: expect.stringMatching(/^(EXPIRED|PENDING)$/),
      paidAt: null,
      providerTxnNo: null,
    });
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: target.id, type: 'payment.succeeded' },
      }),
    ).toBe(0);
  };

  // PAY-7: tiền mặt chốt trước thì IPN muộn là thu trùng, chiều ngược lại KTV bị chặn.
  it.each([true, false])(
    'keeps one settlement when cash competes with a late IPN (cash first %s)',
    async (cashFirst) => {
      const { id: bookingId } = await booking();
      const late = await payment(bookingId);
      const collect = () =>
        request(http)
          .post(`${path}/cash/collected`)
          .auth(technician.token, { type: 'bearer' })
          .set('Idempotency-Key', randomUUID())
          .send({ bookingId });
      if (cashFirst) {
        await collect().expect(201);
        await assertDouble(late);
      } else {
        expect(await ipn(late.txnRef, String(++transactionNo))).toBe('00');
        expect((await collect().expect(409)).body.code).toBe(ErrorCode.PAYMENT_NOT_ALLOWED);
        expect(await prisma.paymentMismatch.count({ where: { targetId: late.id } })).toBe(0);
      }
      await assertCompletedOnce(bookingId);
    },
  );

  // ADR-0003: lượt nào được xác nhận trước cũng chỉ hoàn tất lịch một lần.
  it.each([true, false])(
    'records only the second charge (older IPN first %s)',
    async (oldFirst) => {
      const { id: bookingId } = await booking();
      const old = await payment(bookingId);
      const retry = await prisma.payment.create({
        data: { ...attempt(3), bookingId, method: 'GATEWAY' },
      });
      const [winner, duplicate] = oldFirst ? [old, retry] : [retry, old];
      expect(await ipn(winner.txnRef, String(++transactionNo))).toBe('00');
      await assertDouble(duplicate);
      await assertCompletedOnce(bookingId);
    },
  );

  // Nợ phí hủy đã trả không được thu lại dù lịch không mang trạng thái PAID.
  it('flags a second charge against an already paid debt', async () => {
    const { id: bookingId } = await booking('CANCELLED');
    const debt = await prisma.customerDebt.create({
      data: {
        bookingId,
        customerId: customer.id,
        amount,
        kind: 'LATE_CANCELLATION',
        status: 'PAID',
        paidAt: ago(1),
      },
    });
    const late = await prisma.payment.create({
      data: { ...attempt(), bookingId, method: 'GATEWAY', debtId: debt.id, status: 'EXPIRED' },
    });
    await assertDouble(late);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: late.id } })).status).toBe(
      'EXPIRED',
    );
  });

  const scan = () => app.get(PaymentReconcileService).scan();
  const query = (answers: Map<string, GatewayQueryResult | Error>) =>
    jest
      .spyOn(app.get(MockVnpayProvider), 'queryTransaction')
      .mockImplementation(async ({ txnRef }) => {
        const answer = answers.get(txnRef);
        if (answer instanceof Error) throw answer;
        return answer ?? { outcome: 'unknown', code: '99' };
      });
  const charge = (outcome: 'paid' | 'review' = 'paid', value = amount) => ({
    outcome,
    code: outcome === 'paid' ? '00' : '07',
    providerTxnNo: String(++transactionNo),
    amount: value,
  });

  // ADR-0009: chỉ kết quả đã thu mới được ghi tiền, dù IPN vắng mặt hay đã quá hạn.
  it.each(['PAYMENT', 'TOP_UP'] as const)(
    'continues after errors and settles %s exactly once without IPN',
    async (targetType) => {
      const isPayment = targetType === 'PAYMENT';
      const targets: { id: string; txnRef: string }[] = [];
      const answers = new Map<string, GatewayQueryResult | Error>();
      const results = [
        new Error('QueryDR timeout'),
        { outcome: 'unknown', code: '99' },
        { outcome: 'not_paid', code: '01' },
        charge('review'),
        charge('paid', amount + 1),
        charge(),
      ] satisfies (GatewayQueryResult | Error)[];
      // Các lượt có tuổi khác nhau để lỗi xảy ra trước kết quả đã thu; lần quét sau kiểm chống ghi lặp.
      for (const [index, result] of results.entries()) {
        const data = {
          ...attempt(30 - index),
          status: index === 5 ? ('EXPIRED' as const) : ('PENDING' as const),
        };
        const row = isPayment
          ? await prisma.payment.create({
              data: { ...data, bookingId: (await booking()).id, method: 'GATEWAY' },
            })
          : await prisma.technicianTopUp.create({ data: { ...data, technicianId: technician.id } });
        targets.push(row);
        answers.set(row.txnRef, result);
      }
      const spy = query(answers);
      await scan();
      const paid = targets[5];
      const where = { id: paid.id };
      const settled = isPayment
        ? await prisma.payment.findUniqueOrThrow({ where })
        : await prisma.technicianTopUp.findUniqueOrThrow({ where });
      expect(settled).toMatchObject({ status: 'SUCCEEDED', paidAt: expect.any(Date) });
      await scan();
      expect(spy.mock.calls.filter(([row]) => row.txnRef === paid.txnRef)).toHaveLength(1);
      for (const target of targets.slice(0, 5)) {
        expect(spy).toHaveBeenCalledWith(expect.objectContaining({ txnRef: target.txnRef }));
        const where = { id: target.id };
        expect(
          isPayment
            ? await prisma.payment.findUniqueOrThrow({ where })
            : await prisma.technicianTopUp.findUniqueOrThrow({ where }),
        ).toMatchObject({ status: 'PENDING', paidAt: null });
      }
      const mismatches = await prisma.paymentMismatch.findMany({
        where: { targetId: { in: targets.map((row) => row.id) } },
      });
      expect(mismatches).toHaveLength(2);
      expect(mismatches).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'REVIEW',
            targetType,
            targetId: targets[3].id,
            source: 'reconcile',
          }),
          expect.objectContaining({
            kind: 'AMOUNT',
            targetType,
            targetId: targets[4].id,
            source: 'reconcile',
          }),
        ]),
      );
      if ('bookingId' in settled) {
        await assertCompletedOnce(settled.bookingId);
      } else {
        expect(
          await prisma.technicianLedgerEntry.findMany({
            where: { technicianId: technician.id, kind: 'TOP_UP' },
          }),
        ).toMatchObject([{ amount }]);
        expect(
          await prisma.outboxEvent.count({
            where: { type: 'technician.top_up_succeeded', aggregateId: paid.id },
          }),
        ).toBe(1);
        expect(
          await prisma.auditLog.count({
            where: { action: 'technician.top_up_succeeded', entityId: paid.id },
          }),
        ).toBe(1);
      }
    },
  );

  // PAY-7: việc quét lại sau khi thu tiền mặt không được kích hoạt một khoản thu nhập khác.
  it('deduplicates a cash conflict across QueryDR and IPN', async () => {
    const { id: bookingId } = await booking();
    const late = await payment(bookingId, 'PENDING');
    await request(http)
      .post(`${path}/cash/collected`)
      .auth(technician.token, { type: 'bearer' })
      .set('Idempotency-Key', randomUUID())
      .send({ bookingId })
      .expect(201);
    const result = charge();
    query(new Map([[late.txnRef, result]]));
    await scan();
    expect(await ipn(late.txnRef, result.providerTxnNo)).toBe('02');
    expect(await prisma.paymentMismatch.findMany({ where: { targetId: late.id } })).toMatchObject([
      {
        kind: 'DOUBLE_PAYMENT',
        source: 'reconcile',
        providerTransactionNo: result.providerTxnNo,
      },
    ]);
    await assertCompletedOnce(bookingId);
  });

  // B6 / ADR-0003: hai vị trí mã 07 đều cần kiểm tra thủ công. IPN sai tiền vẫn phải trả 04.
  it.each(['vnp_ResponseCode', 'vnp_TransactionStatus'])(
    'records a signed 07 in %s without settling',
    async (field) => {
      const row = await payment((await booking()).id, 'PENDING');
      const number = String(++transactionNo);
      for (let i = 0; i < 2; i++) {
        expect(await ipn(row.txnRef, number, { [field]: '07' })).toBe('00');
        expect(await ipn(row.txnRef, number, { vnp_Amount: '1' })).toBe('04');
      }
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
        'PENDING',
      );
      const rows = await prisma.paymentMismatch.findMany({
        where: { targetId: row.id },
        orderBy: { kind: 'asc' },
      });
      expect(rows.map((r) => r.kind).sort()).toEqual(['AMOUNT', 'REVIEW']);
      expect(Number(rows.find((r) => r.kind === 'AMOUNT')?.receivedAmount)).toBe(0.01);
    },
  );

  // HC-128: chỉ admin được tra sai lệch, tham số dư hoặc vượt giới hạn bị từ chối.
  it('enforces access and strict limits on mismatches', async () => {
    const list = () => request(http).get(`${path}/mismatches`);
    expect((await list().expect(401)).body.code).toBe(ErrorCode.UNAUTHENTICATED);
    for (const user of [customer, technician]) {
      expect((await list().auth(user.token, { type: 'bearer' }).expect(403)).body.code).toBe(
        ErrorCode.FORBIDDEN,
      );
    }
    for (const params of [{ limit: '0' }, { limit: '101' }, { limit: '1.5' }, { other: '1' }]) {
      expect(
        (await list().auth(admin.token, { type: 'bearer' }).query(params).expect(400)).body.code,
      ).toBe(ErrorCode.VALIDATION_FAILED);
    }
  });

  // HC-130: đếm lần đầu trong [from,to), không chuyển kỳ báo cáo khi cổng gửi lại.
  it('lists newest first and counts first sightings only in the half-open report window', async () => {
    const row = await payment((await booking()).id, 'PENDING');
    const first = String(++transactionNo);
    const second = String(++transactionNo);
    const bad = { vnp_Amount: '1' };
    expect(await ipn(row.txnRef, first, bad)).toBe('04');
    expect(await ipn(row.txnRef, second, bad)).toBe('04');
    // Gán hai biên cố định để kỳ thử không đếm nhầm dữ liệu của bộ e2e khác.
    const from = new Date('2090-01-01T00:00:00Z');
    const to = new Date('2090-01-02T00:00:00Z');
    for (const [providerTransactionNo, createdAt] of [
      [first, from],
      [second, to],
    ] as const) {
      await prisma.paymentMismatch.updateMany({
        where: { targetId: row.id, providerTransactionNo },
        data: { createdAt },
      });
    }
    expect(await ipn(row.txnRef, first, bad)).toBe('04');
    const latest = await request(http)
      .get(`${path}/mismatches`)
      .query({ limit: 1 })
      .auth(admin.token, { type: 'bearer' })
      .expect(200);
    expect(paymentMismatchSchema.array().parse(latest.body)).toMatchObject([
      {
        kind: 'AMOUNT',
        source: 'ipn',
        providerTransactionNo: second,
        receivedAmount: 0.01,
        targetId: row.id,
      },
    ]);
    const summary = await request(http)
      .get(`${path}/finance/summary`)
      .auth(admin.token, { type: 'bearer' })
      .query({ from: from.toISOString(), to: to.toISOString() })
      .expect(200);
    expect(summary.body.mismatched).toBe(1);
  });

  // HC-128: loại sai cổng, tiền mặt, lượt mới hoặc quá cũ và giới hạn tần suất sau một giờ.
  it('selects only eligible attempts and throttles older attempts for one hour', async () => {
    const { id: bookingId } = await booking();
    const excluded = [
      attempt(0),
      attempt(1441),
      { ...attempt(), provider: 'vnpay' },
      { ...attempt(), status: 'FAILED' as const },
      { ...attempt(), method: 'CASH' as const },
    ];
    const older = attempt(61);
    await prisma.payment.createMany({
      data: [...excluded, older].map((row) => ({ bookingId, method: 'GATEWAY' as const, ...row })),
    });
    const spy = query(new Map());
    await scan();
    await scan();
    const refs = spy.mock.calls.map(([row]) => row.txnRef);
    for (const row of excluded) expect(refs).not.toContain(row.txnRef);
    expect(refs.filter((ref) => ref === older.txnRef)).toHaveLength(1);
  });

  // VNPay từ chối hỏi lại trong 5 phút (mã 94), nên nhịp quét nhanh cũng không được hỏi dồn một lượt.
  it('waits five minutes before asking about the same attempt again', async () => {
    const { id: bookingId } = await booking();
    const row = await payment(bookingId, 'PENDING');
    const spy = query(new Map());
    const calls = () => spy.mock.calls.filter(([{ txnRef }]) => txnRef === row.txnRef).length;
    await scan();
    await scan();
    expect(calls()).toBe(1);
    const where = { id: row.id };
    await prisma.payment.update({ where, data: { lastQueriedAt: ago(4) } });
    await scan();
    expect(calls()).toBe(1);
    await prisma.payment.update({ where, data: { lastQueriedAt: ago(6) } });
    await scan();
    expect(calls()).toBe(2);
  });

  // Lượt cũ được xác nhận muộn sau khi khách đã mở lượt mới: app phải thấy khoản đã thu, không phải lượt bỏ dở.
  // Lượt mới bị thu trùng chỉ báo một lần rồi thôi hỏi cổng.
  it('shows the settled attempt and stops asking about a recorded double charge', async () => {
    const { id: bookingId } = await booking();
    const old = await payment(bookingId);
    const retry = await prisma.payment.create({
      data: { ...attempt(3), bookingId, method: 'GATEWAY' },
    });
    expect(await ipn(old.txnRef, String(++transactionNo))).toBe('00');
    const shown = await request(http)
      .get(`${path}/booking/${bookingId}`)
      .auth(customer.token, { type: 'bearer' })
      .expect(200);
    expect(shown.body.payment).toMatchObject({ paymentId: old.id, status: 'SUCCEEDED' });

    const spy = query(new Map([[retry.txnRef, charge()]]));
    const calls = () => spy.mock.calls.filter(([{ txnRef }]) => txnRef === retry.txnRef).length;
    await scan();
    await prisma.payment.update({ where: { id: retry.id }, data: { lastQueriedAt: ago(120) } });
    await scan();
    expect(calls()).toBe(1);
    expect(await prisma.paymentMismatch.count({ where: { targetId: retry.id } })).toBe(1);
    await assertCompletedOnce(bookingId);
  });

  // PAY-7: lượt PENDING quá hạn trước khi báo nợ phải tất toán luôn nợ dịch vụ mới mở.
  it('settles an unpaid service debt opened after checkout', async () => {
    const { id: bookingId } = await booking();
    const late = await payment(bookingId, 'PENDING');
    const debt = await prisma.customerDebt.create({
      data: {
        customerId: customer.id,
        bookingId,
        kind: 'UNPAID_SERVICE',
        amount,
      },
    });
    query(new Map([[late.txnRef, charge()]]));
    await scan();
    await scan();
    expect(await prisma.customerDebt.findUniqueOrThrow({ where: { id: debt.id } })).toMatchObject({
      status: 'PAID',
      paidAt: expect.any(Date),
    });
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: debt.id, type: 'customer_debt.paid' },
      }),
    ).toBe(1);
    await assertCompletedOnce(bookingId);
  });

  // HC-128: hai bảng dùng chung giới hạn 50, ưu tiên lượt chưa từng truy vấn.
  it('shares one batch across both tables and defers recently queried attempts', async () => {
    const { id: bookingId } = await booking();
    const recent = { ...attempt(35), lastQueriedAt: ago(10) };
    const payments = Array.from({ length: 25 }, () => attempt());
    const topUps = Array.from({ length: 25 }, () => attempt());
    try {
      await prisma.payment.createMany({
        data: [...payments, recent].map((row) => ({
          ...row,
          bookingId,
          method: 'GATEWAY' as const,
        })),
      });
      await prisma.technicianTopUp.createMany({
        data: topUps.map((row) => ({ ...row, technicianId: technician.id })),
      });
      const spy = query(new Map());
      await scan();
      const refs = spy.mock.calls.map(([row]) => row.txnRef);
      expect(new Set(refs).size).toBe(50);
      expect(spy).toHaveBeenCalledTimes(50);
      expect(refs).not.toContain(recent.txnRef);
      await scan();
      expect(spy).toHaveBeenCalledWith(expect.objectContaining({ txnRef: recent.txnRef }));
    } finally {
      await prisma.payment.deleteMany({ where: { bookingId } });
      await prisma.technicianTopUp.deleteMany({
        where: { txnRef: { in: topUps.map((row) => row.txnRef) } },
      });
    }
  });

  // So số giao dịch của cổng trên cùng một txnRef, kể cả payment đã hoàn.
  it.each(['SUCCEEDED', 'REFUNDED'] as const)(
    'B1 records a second charge once on a %s payment',
    async (status) => {
      const row = await payment((await booking()).id, 'PENDING');
      const first = String(++transactionNo);
      const second = String(++transactionNo);
      expect(await ipn(row.txnRef, first)).toBe('00');
      if (status === 'REFUNDED') {
        await prisma.payment.update({ where: { id: row.id }, data: { status } });
      }
      const where = { targetId: row.id };
      for (let replay = 0; replay < 2; replay++) {
        expect(await ipn(row.txnRef, second)).toBe('02');
        expect(await prisma.paymentMismatch.findMany({ where })).toMatchObject([
          { kind: 'DOUBLE_PAYMENT', providerTransactionNo: second, targetType: 'PAYMENT' },
        ]);
      }
      expect(await prisma.payment.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
        status,
        providerTxnNo: first,
      });
      expect(
        await prisma.outboxEvent.count({
          where: { aggregateId: row.id, type: 'payment.succeeded' },
        }),
      ).toBe(1);
    },
  );

  // Dùng sổ KTV riêng để thấy chính xác khoản nạp được ghi có một lần.
  it('B2 records a second top-up charge without crediting it again', async () => {
    const tech = await actor('TECHNICIAN');
    await prisma.technicianProfile.create({
      data: { userId: tech.id, skills: ['CLEANING'], serviceAreas: [] },
    });
    const row = await prisma.technicianTopUp.create({
      data: { ...attempt(5), technicianId: tech.id, status: 'PENDING' },
    });
    const first = String(++transactionNo);
    const second = String(++transactionNo);
    expect(await ipn(row.txnRef, first)).toBe('00');
    for (let replay = 0; replay < 2; replay++) {
      expect(await ipn(row.txnRef, second)).toBe('02');
      expect(await prisma.paymentMismatch.findMany({ where: { targetId: row.id } })).toMatchObject([
        { kind: 'DOUBLE_PAYMENT', providerTransactionNo: second, targetType: 'TOP_UP' },
      ]);
    }
    expect(await prisma.technicianTopUp.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject(
      {
        status: 'SUCCEEDED',
        providerTxnNo: first,
      },
    );
    expect(
      await prisma.technicianLedgerEntry.findMany({ where: { technicianId: tech.id } }),
    ).toMatchObject([{ kind: 'TOP_UP', status: 'AVAILABLE', amount }]);
    expect(
      await prisma.outboxEvent.count({
        where: { aggregateId: row.id, type: 'technician.top_up_succeeded' },
      }),
    ).toBe(1);
  });

  // Trình duyệt quay về sau IPN cùng mã là phát lại, không phải thu lần hai.
  it('B3 accepts the original charge replay through IPN and return without a mismatch', async () => {
    const row = await payment((await booking()).id, 'PENDING');
    const number = String(++transactionNo);
    expect(await ipn(row.txnRef, number)).toBe('00');
    expect(await ipn(row.txnRef, number)).toBe('02');
    await request(http).get(`${path}/vnpay/return`).query(callback(row.txnRef, number)).expect(200);
    expect(await prisma.paymentMismatch.count({ where: { targetId: row.id } })).toBe(0);
    await assertCompletedOnce(row.bookingId);
  });

  // Đối chiếu số tiền trước khi xét mã thu lần hai, nhưng thất bại đúng tiền không sinh sai lệch.
  it('B4 ignores a second failed charge and flags a second charge of the wrong amount', async () => {
    const row = await payment((await booking()).id, 'PENDING');
    const first = String(++transactionNo);
    const second = String(++transactionNo);
    expect(await ipn(row.txnRef, first)).toBe('00');
    expect(
      await ipn(row.txnRef, second, { vnp_ResponseCode: '51', vnp_TransactionStatus: '02' }),
    ).toBe('02');
    const where = { targetId: row.id };
    expect(await prisma.paymentMismatch.count({ where })).toBe(0);
    expect(await ipn(row.txnRef, second, { vnp_Amount: String((amount + 1) * 100) })).toBe('04');
    const mismatches = await prisma.paymentMismatch.findMany({ where });
    expect(mismatches).toMatchObject([
      { kind: 'AMOUNT', providerTransactionNo: second, expectedAmount: amount },
    ]);
    expect(Number(mismatches[0].receivedAmount)).toBe(amount + 1);
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      status: 'SUCCEEDED',
      providerTxnNo: first,
    });
  });

  // Hai IPN song song có thể thắng theo bất kỳ thứ tự nào nhưng chỉ một IPN ghi tiền.
  it('B5 settles one of two simultaneous charges and records the other as a mismatch', async () => {
    const row = await payment((await booking()).id, 'PENDING');
    const numbers = [String(++transactionNo), String(++transactionNo)];
    const codes = await Promise.all(numbers.map((number) => ipn(row.txnRef, number)));
    expect([...codes].sort()).toEqual(['00', '02']);
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      status: 'SUCCEEDED',
      providerTxnNo: numbers[codes.indexOf('00')],
    });
    expect(await prisma.paymentMismatch.findMany({ where: { targetId: row.id } })).toMatchObject([
      { kind: 'DOUBLE_PAYMENT', providerTransactionNo: numbers[codes.indexOf('02')] },
    ]);
    await assertCompletedOnce(row.bookingId);
  });

  // Giao dịch đã kết thúc lỗi không được ghi tiền khi cổng đổi kết quả sang thành công.
  it.each([
    ['51', 'FAILED'],
    ['24', 'CANCELLED'],
  ])('B6 records REVIEW for success after %s (%s)', async (failureCode, status) => {
    const row = await payment((await booking()).id, 'PENDING');
    await prisma.payment.update({ where: { id: row.id }, data: { expiresAt: ago(-10) } });
    const number = String(++transactionNo);
    expect(
      await ipn(row.txnRef, number, { vnp_ResponseCode: failureCode, vnp_TransactionStatus: '02' }),
    ).toBe('00');
    expect(await ipn(row.txnRef, number)).toBe('00');
    expect(await prisma.paymentMismatch.findMany({ where: { targetId: row.id } })).toMatchObject([
      { kind: 'REVIEW', providerTransactionNo: number },
    ]);
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      status,
      paidAt: null,
    });
    expect(
      await prisma.outboxEvent.count({ where: { aggregateId: row.id, type: 'payment.succeeded' } }),
    ).toBe(0);
  });

  // Mã 04 ở trạng thái cổng là yêu cầu rà soát; mã 04 của merchant dành cho sai tiền.
  it('B6 records REVIEW for a signed gateway transaction status 04', async () => {
    const row = await payment((await booking()).id, 'PENDING');
    const number = String(++transactionNo);
    expect(await ipn(row.txnRef, number, { vnp_TransactionStatus: '04' })).toBe('00');
    expect(await prisma.paymentMismatch.findMany({ where: { targetId: row.id } })).toMatchObject([
      { kind: 'REVIEW', providerTransactionNo: number },
    ]);
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      status: 'PENDING',
      paidAt: null,
    });
  });
});
