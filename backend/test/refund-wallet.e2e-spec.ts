/**
 * E2E hoàn tiền vào Ví (docs/specs/wallet.md): khiếu nại dịch vụ và hủy đơn Chợ, qua HTTP và PostgreSQL thật.
 * Trọng tâm là tiền không vào ví hai lần, không vượt số đã trả, và khoản đã gửi sang cổng không được trả thêm.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { orderWalletSchema, refundSucceededSchema, type UserRole } from '@homecare/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppConfig } from '../src/common/config/app-config';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';
import { OrderRefundService } from '../src/modules/orders/service/order-refund.service';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../src/modules/payments';

type Actor = { id: string; token: string };
const HOUR_MS = 3_600_000;
const PAID = 200_000;
const EARNING = 160_000;

describe('Hoàn tiền vào Ví (e2e)', () => {
  let app: NestExpressApplication, http: Server, db: PrismaService;
  let admin: Actor, serviceId: string;
  let gateway: jest.SpyInstance;

  const actor = async (role: UserRole): Promise<Actor> => {
    const { id } = await db.user.create({
      data: {
        email: `${randomUUID()}@example.org`,
        fullName: 'Người dùng thử ví',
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

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    db = app.get(PrismaService);
    const config = app.get(AppConfig);
    const get = config.get.bind(config);
    jest
      .spyOn(config, 'get')
      .mockImplementation((key) => (key === 'REFUND_TO_WALLET' ? true : get(key)));
    gateway = jest
      .spyOn(app.get<PaymentProvider>(PAYMENT_PROVIDER), 'refund')
      .mockResolvedValue('gateway-ref');
    admin = await actor('ADMIN');
    serviceId = (
      await db.service.create({
        data: {
          code: `WALLET-${randomUUID()}`,
          domain: 'REPAIR',
          title: 'Sửa máy lạnh',
          description: 'Dịch vụ thử ví',
          basePrice: PAID,
          durationMin: 60,
        },
      })
    ).id;
  });
  beforeEach(() => gateway.mockClear());
  afterAll(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  const call = (who: Actor, method: 'get' | 'post', path: string, key: string = randomUUID()) =>
    request(http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${who.token}`)
      .set('Idempotency-Key', key);
  const walletOf = async (who: Actor) =>
    orderWalletSchema.parse((await call(who, 'get', '/orders/wallet').expect(200)).body);
  const entriesOf = (who: Actor) => db.walletEntry.findMany({ where: { ownerId: who.id } });
  const refund = (bookingId: string, amount: number, key?: string) =>
    call(admin, 'post', '/payments/refunds', key).send({
      bookingId,
      amount,
      reason: 'Làm chưa sạch',
    });

  /** Lịch đã hoàn tất, đã trả tiền và thợ đã có dòng thu nhập, như luồng thanh toán thật để lại. */
  async function paidBooking(method: 'GATEWAY' | 'CASH' = 'GATEWAY') {
    const [customer, technician] = await Promise.all([actor('CUSTOMER'), actor('TECHNICIAN')]);
    const booking = await db.booking.create({
      data: {
        code: `HC-${randomUUID().slice(0, 8)}`,
        customerId: customer.id,
        technicianId: technician.id,
        serviceId,
        addressSnapshot: {},
        lat: 10.78,
        lng: 106.7,
        scheduledStart: new Date(Date.now() - 3 * HOUR_MS),
        scheduledEnd: new Date(Date.now() - 2 * HOUR_MS),
        status: 'COMPLETED',
        paymentStatus: 'PAID',
        subtotal: PAID,
        total: PAID,
        statusHistory: { create: { from: 'WORK_DONE', to: 'COMPLETED', actorRole: 'SYSTEM' } },
      },
    });
    const payment = await db.payment.create({
      data: {
        bookingId: booking.id,
        amount: PAID,
        method,
        provider: method === 'CASH' ? 'cash' : 'mock-vnpay',
        status: 'SUCCEEDED',
        txnRef: randomUUID().replaceAll('-', '').slice(0, 20),
        providerTxnNo: method === 'CASH' ? null : String(Math.floor(Math.random() * 1e14) + 1),
        paidAt: new Date(),
        expiresAt: new Date(Date.now() + HOUR_MS),
      },
    });
    await db.technicianLedgerEntry.create({
      data: {
        technicianId: technician.id,
        bookingId: booking.id,
        paymentId: payment.id,
        kind: 'EARNING',
        amount: EARNING,
        originalAmount: EARNING,
        availableAt: new Date(Date.now() + 24 * HOUR_MS),
        sourceKey: `earning:${payment.id}`,
      },
    });
    return { customer, technician, booking, payment };
  }

  it('khiếu nại được duyệt hoàn: tiền vào ví ngay, không gọi cổng, thợ bị trừ đúng tỷ lệ', async () => {
    const { customer, technician, booking, payment } = await paidBooking();
    const dispute = await db.dispute.create({
      data: {
        bookingId: booking.id,
        customerId: customer.id,
        kind: 'SERVICE_QUALITY',
        description: 'Máy vẫn không lạnh sau khi sửa',
        status: 'REVIEWING',
      },
    });
    const resolve = () =>
      call(admin, 'post', `/admin/disputes/${dispute.id}/resolve`).send({
        outcome: 'REFUND',
        refundAmount: 50_000,
        note: 'Hoàn một phần',
      });
    await resolve().expect(200);
    // Gửi lại cùng quyết định (mất phản hồi, bấm hai lần) không cộng thêm tiền.
    await resolve().expect(200);

    const wallet = await walletOf(customer);
    expect(wallet.refunds).toEqual({ available: 50_000, pending: 0 });
    expect(wallet.entries).toEqual([
      expect.objectContaining({
        kind: 'REFUND',
        amount: 50_000,
        status: 'AVAILABLE',
        title: `Hoàn tiền lịch ${booking.code}`,
      }),
    ]);
    expect(gateway).not.toHaveBeenCalled();
    const row = await db.refund.findUniqueOrThrow({ where: { disputeId: dispute.id } });
    expect(row).toMatchObject({ status: 'SUCCEEDED', providerRefundRef: `wallet:${row.id}` });
    // Hoàn 1/4 số đã trả thì thu lại 1/4 thu nhập của thợ.
    const recovery = await db.technicianLedgerEntry.findFirstOrThrow({
      where: { technicianId: technician.id, kind: 'REFUND_RECOVERY' },
    });
    expect(recovery.amount).toBe(-EARNING / 4);
    // Hoàn một phần thì khoản thu vẫn là đã trả, còn hoàn tiếp được phần còn lại.
    expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe(
      'SUCCEEDED',
    );
    // Ví chỉ có tiền của chính chủ.
    for (const stranger of [technician, await actor('CUSTOMER')])
      expect((await walletOf(stranger)).entries).toEqual([]);

    const event = await db.outboxEvent.findFirstOrThrow({
      where: { type: 'refund.succeeded', aggregateId: row.id },
    });
    expect(refundSucceededSchema.parse(event.payload)).toMatchObject({
      destination: 'WALLET',
      customerId: customer.id,
    });
  });

  it('cùng một yêu cầu gửi song song chỉ vào ví một lần, tổng hoàn không vượt số đã trả', async () => {
    const { customer, booking, payment } = await paidBooking();
    const key = randomUUID();
    await Promise.all([1, 2, 3].map(() => refund(booking.id, 120_000, key)));
    expect((await entriesOf(customer)).map(({ amount }) => amount)).toEqual([120_000]);

    // Hai quyết định khác nhau tranh phần còn lại 80.000: chỉ một được nhận.
    const race = await Promise.all([1, 2].map(() => refund(booking.id, 80_000)));
    expect(race.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect((await walletOf(customer)).refunds.available).toBe(PAID);
    expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe(
      'REFUNDED',
    );
    await refund(booking.id, 1).expect(409);
    expect(await entriesOf(customer)).toHaveLength(2);
  });

  it('khoản đã gửi sang cổng hoặc admin đã nhận tay thì không được trả thêm vào ví', async () => {
    // Các dòng này giống khoản lập trước khi có Ví: `toWallet` để mặc định là false.
    const reserve = async (sent: { gatewayRequestedAt?: Date; claimed?: boolean }) => {
      const s = await paidBooking();
      const key = randomUUID();
      await db.refund.create({
        data: {
          paymentId: s.payment.id,
          actorId: admin.id,
          idempotencyKey: key,
          amount: 30_000,
          reason: 'Làm chưa sạch',
          recoverTechnician: true,
          gatewayRequestedAt: sent.gatewayRequestedAt,
          ...(sent.claimed ? { manualClaimedBy: admin.id, manualClaimedAt: new Date() } : {}),
        },
      });
      return { ...s, retry: () => refund(s.booking.id, 30_000, key) };
    };
    const sent = await reserve({ gatewayRequestedAt: new Date(Date.now() - 5 * 60_000) });
    expect((await sent.retry().expect(201)).body).toMatchObject({ destination: 'GATEWAY' });
    expect(gateway).toHaveBeenCalledTimes(1);
    expect(await entriesOf(sent.customer)).toEqual([]);

    // Khoản cũ hơn cả mốc gửi cổng: không biết đã gửi hay chưa thì cũng không được trả vào ví.
    const unknown = await reserve({});
    expect((await unknown.retry().expect(201)).body).toMatchObject({ destination: 'GATEWAY' });
    expect(await entriesOf(unknown.customer)).toEqual([]);
    gateway.mockClear();

    const claimed = await reserve({ claimed: true });
    await claimed.retry().expect(503);
    expect(gateway).not.toHaveBeenCalled();
    expect(await entriesOf(claimed.customer)).toEqual([]);
  });

  it('đơn trả tiền mặt vẫn nhận mã ưu đãi, chỉ admin được hoàn', async () => {
    const { customer, booking } = await paidBooking('CASH');
    await call(customer, 'post', '/payments/refunds')
      .send({ bookingId: booking.id, amount: 10_000, reason: 'Tự hoàn' })
      .expect(403);
    const { body } = await refund(booking.id, 10_000).expect(201);
    expect(body).toMatchObject({
      destination: 'VOUCHER',
      voucherCode: expect.stringMatching(/^REFUND-/),
    });
    expect(await entriesOf(customer)).toEqual([]);
  });

  /** Đơn Chợ đã trả tiền, chưa giao, kèm dòng thu tiền trong sổ kép. */
  async function paidOrder(buyer: Actor, seller: Actor) {
    const until = new Date(Date.now() + 24 * HOUR_MS);
    const order = await db.order.create({
      data: {
        buyerId: buyer.id,
        total: 125_000,
        holdUntil: until,
        idempotencyKey: randomUUID(),
        fingerprint: randomUUID(),
        address: { name: 'Mai', addressText: '12 Nguyễn Trãi' },
        orderPayment: {
          create: {
            amount: 125_000,
            status: 'SUCCEEDED',
            paidAt: new Date(),
            provider: 'mock-vnpay',
            txnRef: randomUUID(),
            expiresAt: until,
            paymentUrl: 'https://example.org',
          },
        },
        sellerOrders: {
          create: {
            sellerId: seller.id,
            channel: 'SHOP',
            subtotal: 100_000,
            shipping: 25_000,
            protection: 0,
            platformFee: 3_000,
            sellerNet: 97_000,
            total: 125_000,
            status: 'AWAITING_PICKUP',
            orderItems: {
              create: {
                productId: randomUUID(),
                variantId: randomUUID(),
                title: 'Đèn bàn',
                category: 'DECOR',
                qty: 1,
                unitPrice: 100_000,
              },
            },
          },
        },
      },
      include: { sellerOrders: true, orderPayment: true },
    });
    const sellerOrderId = order.sellerOrders[0].id;
    const paymentId = order.orderPayment!.id;
    await db.orderLedgerEntry.create({
      data: {
        paymentId,
        sellerOrderId,
        sourceKey: randomUUID(),
        amount: 125_000,
        debit: 'GATEWAY',
        credit: 'ESCROW',
      },
    });
    return { sellerOrderId, paymentId };
  }

  it('hủy đơn Chợ: hai worker cùng chạy vẫn chỉ vào ví một lần, sổ kép cân', async () => {
    const [buyer, seller] = await Promise.all([actor('CUSTOMER'), actor('CUSTOMER')]);
    const { sellerOrderId, paymentId } = await paidOrder(buyer, seller);
    await call(buyer, 'post', `/orders/purchases/${sellerOrderId}/cancel`).expect(201);
    const row = await db.orderRefund.findUniqueOrThrow({ where: { sellerOrderId } });
    expect(row).toMatchObject({ toWallet: true, status: 'PENDING', amount: 125_000 });
    expect((await walletOf(buyer)).refunds.available).toBe(0);

    const worker = app.get(OrderRefundService);
    const later = new Date(Date.now() + 1000);
    await Promise.all([worker.process(row.id, later), worker.process(row.id, later)]);
    await worker.process(row.id, new Date(Date.now() + 10 * 60_000));

    expect(gateway).not.toHaveBeenCalled();
    const wallet = await walletOf(buyer);
    expect(wallet.refunds).toEqual({ available: 125_000, pending: 0 });
    expect(wallet.entries.map(({ title }) => title)).toEqual(['Hoàn tiền Đèn bàn']);
    const ledger = await db.orderLedgerEntry.findMany({ where: { paymentId } });
    const balance = (account: string) =>
      ledger.reduce(
        (sum, { debit, credit, amount }) =>
          sum + (credit === account ? amount : 0) - (debit === account ? amount : 0),
        0,
      );
    expect(balance('WALLET')).toBe(125_000);
    for (const account of ['ESCROW', 'REFUND_PAYABLE']) expect(balance(account)).toBe(0);
    expect((await db.orderPayment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe(
      'REFUNDED',
    );
    const notice = await db.outboxEvent.findFirstOrThrow({
      where: { type: 'order.notification', payload: { path: ['userId'], equals: buyer.id } },
    });
    expect(notice.payload).toMatchObject({
      template: 'order.refunded',
      data: { destination: 'WALLET', amount: 125_000 },
    });
  });

  it('ghi sổ ví lỗi thì cả lần hoàn bị hủy, chạy lại mới xong', async () => {
    const { customer, booking, payment } = await paidBooking();
    const key = randomUUID();
    // Chiếm trước khóa nguồn để dòng ví của khoản hoàn này không ghi được.
    const { id } = await db.refund.create({
      data: {
        paymentId: payment.id,
        actorId: admin.id,
        idempotencyKey: key,
        amount: 20_000,
        reason: 'Làm chưa sạch',
        recoverTechnician: true,
        toWallet: true,
      },
    });
    const blocker = await db.walletEntry.create({
      data: {
        ownerId: admin.id,
        kind: 'REFUND',
        amount: 1,
        title: 'Chiếm khóa',
        sourceKey: `refund:${id}`,
      },
    });
    const failed = await refund(booking.id, 20_000, key);
    expect(failed.status).toBeGreaterThanOrEqual(400);
    expect((await db.refund.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
    expect(await db.technicianLedgerEntry.count({ where: { paymentId: payment.id } })).toBe(1);

    await db.walletEntry.delete({ where: { id: blocker.id } });
    await refund(booking.id, 20_000, key).expect(201);
    expect((await walletOf(customer)).refunds.available).toBe(20_000);
  });
});
