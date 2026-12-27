/**
 * E2E khách trả qua app trước khi thợ làm xong (docs/specs/booking-app.md), qua HTTP và PostgreSQL thật.
 * Trọng tâm: tiền không mất, không hoàn hai lần, và thợ chỉ có thu nhập khi làm xong.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  orderWalletSchema,
  signVnpParams,
  type BookingStatus,
  type ServiceDomain,
  type UserRole,
} from '@homecare/shared';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppConfig } from '../src/common/config/app-config';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { BookingTransitionService } from '../src/modules/booking';
import { TokenService } from '../src/modules/identity';
import { EarningEventsListener } from '../src/modules/payments/listener/earning-events.listener';
import { EarningService } from '../src/modules/payments/service/earning.service';
import { PrepaidBookingService } from '../src/modules/payments/service/prepaid-booking.service';

type Actor = { id: string; token: string };
const HOUR_MS = 3_600_000;
const SUBTOTAL = 200_000;
const FEE = 15_000;
const TOTAL = SUBTOTAL + FEE;
const LATE_FEE = 30_000;

describe('Trả trước qua app (e2e)', () => {
  let app: NestExpressApplication, http: Server, db: PrismaService, listener: EarningEventsListener;
  const services = new Map<ServiceDomain, string>();

  const actor = async (role: UserRole): Promise<Actor> => {
    const { id } = await db.user.create({
      data: {
        email: `${randomUUID()}@example.org`,
        fullName: 'Người dùng trả trước',
        passwordHash: 'unused',
        role,
        ...(role === 'TECHNICIAN'
          ? {
              technicianCode: `TECH-${randomUUID()}`,
              technicianProfile: { create: { skills: ['REPAIR' as const] } },
            }
          : {}),
      },
    });
    return { id, token: await app.get(TokenService).signAccessToken({ id, role }, randomUUID()) };
  };
  const call = (who: Actor, method: 'get' | 'post', path: string) =>
    request(http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${who.token}`)
      .set('Idempotency-Key', randomUUID());

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    await new Promise<void>((resolve) => http.listen(0, resolve));
    db = app.get(PrismaService);
    // Máy chủ thật hoàn vào Ví; mặc định trong test là hoàn qua cổng.
    const config = app.get(AppConfig);
    const get = config.get.bind(config);
    jest
      .spyOn(config, 'get')
      .mockImplementation((key) => (key === 'REFUND_TO_WALLET' ? true : get(key)));
    // Worker thật gọi đúng listener này; ở đây chỉ thay hàng đợi hẹn giờ.
    const queue = { name: 'payments-earnings', add: jest.fn().mockResolvedValue({ id: 'x' }) };
    listener = new EarningEventsListener(
      app.get(EarningService),
      queue as unknown as Queue,
      app.get(PrepaidBookingService),
    );
    for (const domain of ['REPAIR', 'INSPECTION'] as const)
      services.set(
        domain,
        (
          await db.service.create({
            data: {
              code: `PREPAID-${randomUUID()}`,
              domain,
              title: 'Dịch vụ thử trả trước',
              description: 'Mô tả',
              basePrice: SUBTOTAL,
              durationMin: 60,
            },
          })
        ).id,
      );
  });
  afterAll(async () => {
    await app?.close();
  });

  async function book(
    status: BookingStatus,
    { startsIn = 24 * HOUR_MS, domain = 'REPAIR' as ServiceDomain } = {},
  ) {
    const [customer, technician] = await Promise.all([actor('CUSTOMER'), actor('TECHNICIAN')]);
    const scheduledStart = new Date(Date.now() + startsIn);
    const booking = await db.booking.create({
      data: {
        code: `HC-${randomUUID().slice(0, 8)}`,
        customerId: customer.id,
        technicianId: status === 'PENDING_DISPATCH' ? null : technician.id,
        serviceId: services.get(domain)!,
        addressSnapshot: {},
        lat: 10.78,
        lng: 106.7,
        scheduledStart,
        scheduledEnd: new Date(scheduledStart.getTime() + HOUR_MS),
        status,
        subtotal: SUBTOTAL,
        platformFee: FEE,
        total: TOTAL,
        statusHistory: { create: { from: null, to: status, actorRole: 'SYSTEM' } },
      },
    });
    return { customer, technician, id: booking.id, code: booking.code };
  }

  /** Mở trang trả tiền rồi trả về hàm gửi kết quả "đã trả" có chữ ký của cổng. */
  async function checkout(customer: Actor, bookingId: string) {
    const opened = await call(customer, 'post', '/payments').send({ bookingId }).expect(201);
    const url = new URL(opened.body.paymentUrl as string);
    const read = (key: string) => url.searchParams.get(key)!;
    const answer = {
      vnp_TmnCode: read('vnp_TmnCode'),
      vnp_TxnRef: read('vnp_TxnRef'),
      vnp_Amount: read('vnp_Amount'),
      vnp_OrderInfo: read('vnp_OrderInfo'),
      vnp_PayDate: '20261227000000',
      vnp_TransactionNo: String(Math.floor(Math.random() * 1e12) + 1),
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_BankCode: 'NCB',
      vnp_CardType: 'ATM',
    };
    const secret = app.get(AppConfig).get('VNPAY_HASH_SECRET');
    const signed = { ...answer, vnp_SecureHash: signVnpParams(answer, secret) };
    return async () =>
      (
        await request(http)
          .get('/api/v1/payments/vnpay/ipn')
          .query(new URLSearchParams(signed).toString())
          .expect(200)
      ).body.RspCode as string;
  }
  const pay = async (customer: Actor, id: string) => (await checkout(customer, id))();

  const read = (id: string) => db.booking.findUniqueOrThrow({ where: { id } });
  const walletOf = async (who: Actor) =>
    orderWalletSchema.parse((await call(who, 'get', '/orders/wallet').expect(200)).body).refunds
      .available;
  const ledgerOf = (who: Actor) =>
    db.technicianLedgerEntry.findMany({ where: { technicianId: who.id } });
  const cancel = (customer: Actor, id: string) =>
    call(customer, 'post', `/bookings/${id}/cancel`).send({ reason: 'Đổi kế hoạch' });

  /** Phát lại các sự kiện đã lưu của lịch, đúng cách worker làm; gọi nhiều lần để thử giao trùng. */
  async function deliver(bookingId: string) {
    const events = await db.outboxEvent.findMany({
      where: { aggregateId: bookingId, type: 'booking.status_changed' },
      orderBy: { createdAt: 'asc' },
    });
    for (const event of events) await listener.onPrepaidBookingClosed(event.payload);
    const fees = await db.outboxEvent.findMany({
      where: {
        type: 'payment.cancellation_fee_confirmed',
        payload: { path: ['bookingId'], equals: bookingId },
      },
    });
    for (const event of fees) await listener.onCancellationFeeConfirmed(event.payload);
  }
  const finish = (id: string, technicianId: string) =>
    app
      .get(BookingTransitionService)
      .transition(
        id,
        'WORK_DONE',
        { kind: 'TECHNICIAN', id: technicianId },
        { checkedItems: ['scope', 'result', 'cleanup'], photosComplete: true },
      );

  it('trả ngay khi đang tìm thợ: lịch giữ nguyên trạng thái và lời mời, thợ chưa có thu nhập', async () => {
    const { customer, id } = await book('PENDING_DISPATCH');
    const before = await read(id);
    const ipn = await checkout(customer, id);
    expect(await ipn()).toBe('00');
    expect(await ipn()).toBe('02');
    expect(await read(id)).toMatchObject({
      status: 'PENDING_DISPATCH',
      paymentStatus: 'PAID',
      // Lời mời thợ gắn với version, đổi là lời mời đang chờ hỏng.
      version: before.version,
    });
    await deliver(id);
    expect(await db.technicianLedgerEntry.count({ where: { bookingId: id } })).toBe(0);
    await call(customer, 'post', '/payments').send({ bookingId: id }).expect(409);
  });

  it('thợ báo xong là lịch hoàn tất luôn, thu nhập chờ 24 giờ tính từ lúc xong', async () => {
    const { customer, technician, id } = await book('IN_PROGRESS', { startsIn: -HOUR_MS });
    await pay(customer, id);
    // Khách trả từ hôm qua: thời gian chờ vẫn phải tính từ lúc xong việc.
    await db.payment.updateMany({
      where: { bookingId: id },
      data: { paidAt: new Date(Date.now() - 30 * HOUR_MS) },
    });
    const done = await finish(id, technician.id);
    expect(done.status).toBe('COMPLETED');
    await deliver(id);
    await deliver(id);
    const [entry, ...more] = await ledgerOf(technician);
    expect(more).toEqual([]);
    expect(entry).toMatchObject({ kind: 'EARNING', amount: SUBTOTAL * 0.8, status: 'PENDING' });
    expect(entry.availableAt.getTime()).toBeGreaterThan(Date.now() + 23 * HOUR_MS);
    // Đã trả qua app thì thợ không ghi thu tiền mặt được nữa.
    await call(technician, 'post', '/payments/cash/collected').send({ bookingId: id }).expect(409);
  });

  it('hủy sớm: hoàn đủ vào Ví đúng một lần dù sự kiện giao trùng', async () => {
    const { customer, id } = await book('ASSIGNED');
    await pay(customer, id);
    await cancel(customer, id).expect(200);
    await Promise.all([deliver(id), deliver(id)]);
    await deliver(id);
    expect(await walletOf(customer)).toBe(TOTAL);
    expect(await db.refund.count({ where: { payment: { bookingId: id } } })).toBe(1);
    expect(await db.payment.findFirstOrThrow({ where: { bookingId: id } })).toMatchObject({
      status: 'REFUNDED',
    });
    expect(await db.customerDebt.count({ where: { bookingId: id } })).toBe(0);
  });

  it('hủy muộn: trừ phí ngay từ tiền đã trả, khách không còn nợ, thợ có phần của mình', async () => {
    const { customer, technician, id } = await book('ASSIGNED', { startsIn: HOUR_MS });
    await pay(customer, id);
    await cancel(customer, id).expect(200);
    await deliver(id);
    await deliver(id);
    expect(await walletOf(customer)).toBe(TOTAL - LATE_FEE);
    expect(await db.customerDebt.findFirstOrThrow({ where: { bookingId: id } })).toMatchObject({
      amount: LATE_FEE,
      status: 'PAID',
    });
    expect(await ledgerOf(technician)).toMatchObject([
      { kind: 'CANCELLATION_FEE', amount: LATE_FEE * 0.8 },
    ]);
  });

  it('admin hoàn nốt phí hủy muộn: thợ chỉ bị thu lại phần phí, không tự nhiên có thu nhập', async () => {
    const { customer, technician, id } = await book('ASSIGNED', { startsIn: HOUR_MS });
    await pay(customer, id);
    await cancel(customer, id).expect(200);
    await deliver(id);
    await call(await actor('ADMIN'), 'post', '/payments/refunds')
      .send({ bookingId: id, amount: LATE_FEE, reason: 'Bỏ phí hủy cho khách' })
      .expect(201);
    await deliver(id);
    expect(await walletOf(customer)).toBe(TOTAL);
    const entries = (await ledgerOf(technician)).map(({ kind, amount }) => [kind, amount]);
    expect(entries.sort()).toEqual([
      ['CANCELLATION_FEE', LATE_FEE * 0.8],
      ['REFUND_RECOVERY', -LATE_FEE * 0.8],
    ]);
  });

  it('hoàn tiền trước khi worker ghi thu nhập: 24 giờ chờ vẫn tính từ lúc làm xong', async () => {
    const { customer, technician, id } = await book('IN_PROGRESS');
    await pay(customer, id);
    await db.payment.updateMany({
      where: { bookingId: id },
      data: { paidAt: new Date(Date.now() - 120 * HOUR_MS) },
    });
    await finish(id, technician.id);
    await call(await actor('ADMIN'), 'post', '/payments/refunds')
      .send({ bookingId: id, amount: 10_000, reason: 'Bớt cho khách' })
      .expect(201);
    const earning = (await ledgerOf(technician)).find(({ kind }) => kind === 'EARNING')!;
    expect(earning.status).toBe('PENDING');
    expect(earning.availableAt.getTime()).toBeGreaterThan(Date.now() + 23 * HOUR_MS);
  });

  it('tiền tới sau khi đã hủy: lịch vẫn hủy và tiền về Ví ngay', async () => {
    const { customer, id } = await book('PENDING_DISPATCH');
    const ipn = await checkout(customer, id);
    await cancel(customer, id).expect(200);
    expect(await ipn()).toBe('00');
    expect(await ipn()).toBe('02');
    await deliver(id);
    expect(await read(id)).toMatchObject({ status: 'CANCELLED', paymentStatus: 'UNPAID' });
    expect(await walletOf(customer)).toBe(TOTAL);
  });

  it('hủy tranh với tiền tới cùng lúc: bên nào trước thì khách cũng nhận lại đúng số đã trả', async () => {
    for (let round = 0; round < 4; round++) {
      const { customer, id } = await book('PENDING_DISPATCH');
      const ipn = await checkout(customer, id);
      const [code, cancelled] = await Promise.all([ipn(), cancel(customer, id)]);
      expect([code, cancelled.status]).toEqual(['00', 200]);
      await deliver(id);
      expect(await walletOf(customer)).toBe(TOTAL);
    }
  });

  it('không cho trả lịch của người khác, lịch kiểm định chưa xong, và không cho hoàn tay khi thợ chưa làm', async () => {
    const { customer, id } = await book('ASSIGNED');
    await call(await actor('CUSTOMER'), 'post', '/payments')
      .send({ bookingId: id })
      .expect(404);
    const inspection = await book('IN_PROGRESS', { domain: 'INSPECTION' });
    await call(inspection.customer, 'post', '/payments')
      .send({ bookingId: inspection.id })
      .expect(409);
    await pay(customer, id);
    const refused = await call(await actor('ADMIN'), 'post', '/payments/refunds')
      .send({ bookingId: id, amount: 10_000, reason: 'Hoàn nhầm chỗ' })
      .expect(409);
    expect(refused.body.code).toBe('REFUND_NOT_ALLOWED');
  });
});
