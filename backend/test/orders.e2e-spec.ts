// E2E đơn hàng: chỉ thay bốn cổng chợ, chạy thật giao dịch, chữ ký và sổ.
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import {
  signVnpParams,
  purchaseOrderSchema,
  orderPreviewSchema,
  orderWalletSchema,
  type ItemRef,
  type CartLine,
  type PurchaseOrder,
} from '@homecare/shared';
import { OutboxService } from '../src/common/outbox/outbox.service';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppConfig } from '../src/common/config/app-config';
import { AppException } from '../src/common/http/app.exception';
import { PrismaService, type DbClient } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';
import {
  MarketItemService,
  ReferralService,
  ResaleSaleService,
  ShopStatsService,
  ShopStockService,
  type SaleLine,
} from '../src/modules/orders/ports';
import { OrderMoneyService } from '../src/modules/orders';
import {
  HoldExpiryService,
  ReportExpiryService,
} from '../src/modules/orders/service/order-expiry.service';
import { OrderRefundService } from '../src/modules/orders/service/order-refund.service';
import {
  GatewayRefundRejectedError,
  PAYMENT_PROVIDER,
  type PaymentProvider,
} from '../src/modules/payments';
import { PaymentSettlementService } from '../src/modules/payments/service/payment-settlement.service';

describe('Đơn hàng', () => {
  let app: NestExpressApplication, http: Server, db: PrismaService, addressId: string;
  type Actor = { id: string; token: string };
  let buyer: Actor, seller: Actor, other: Actor;
  const listing: CartLine = {
    ref: { kind: 'LISTING', id: randomUUID() },
    qty: 1,
    variantId: null,
    seenPrice: 3500000,
  };
  const product: CartLine = {
    ref: { kind: 'PRODUCT', id: randomUUID() },
    qty: 1,
    variantId: randomUUID(),
    seenPrice: 2490000,
  };
  const actor = async (role: 'CUSTOMER' | 'ADMIN' = 'CUSTOMER') => {
    const user = await db.user.create({
      data: {
        email: randomUUID() + '@example.com',
        passwordHash: 'unused',
        role,
        fullName: 'Người mua',
      },
    });
    return {
      id: user.id,
      token: await app.get(TokenService).signAccessToken({ id: user.id, role }, randomUUID()),
    };
  };
  const line = (i: CartLine): SaleLine => ({
    ref: i.ref,
    variantId: i.variantId,
    sellerId: seller.id,
    category: i.variantId ? 'KITCHEN' : 'WASHER',
    title: i.ref.kind,
    unitPrice: i.seenPrice,
    photoKey: null,
    variantLabel: null,
    district: 'Quận 1',
  });
  const market = {
    cards: async (refs: ItemRef[]) =>
      refs.map((ref) => ({
        ref,
        availability: 'AVAILABLE',
        title: ref.kind,
        category: 'WASHER',
        price: 3500000,
        priceMax: null,
        photoPath: '/photos/a',
        badge: 'INSPECTED',
        seller: { name: 'Shop', shopId: null, publicId: null },
        district: 'Quận 1',
        commissionPercent: 1,
        soldCount: 0,
        isMine: false,
      })),
  };
  const resale = {
    lockForSale: async (ids: string[], _: string, tx: DbClient) => {
      // Mô phỏng khóa cổng resale, dùng Reservation thật để thấy đúng kết quả sau commit.
      const rows: SaleLine[] = [];
      for (const id of ids) {
        await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext('test.resale'),hashtext(${id}))`;
        if (
          await tx.reservation.count({
            where: { listingId: id, status: { in: ['HELD', 'CONSUMED'] } },
          })
        )
          throw AppException.conflict('ITEM_UNAVAILABLE', 'Đã có người mua');
        rows.push({ ...line(listing), ref: { kind: 'LISTING', id } });
      }
      return rows;
    },
    hold: jest.fn(),
    releaseHold: jest.fn(),
    markSold: jest.fn(),
    reopenAfterReturn: jest.fn(),
  };
  const shop = { reserve: async () => [line(product)], giveBack: jest.fn() };
  const referral = {
    attribute: async (_: string, items: { ref: ItemRef }[]) =>
      items.map(({ ref }) => ({
        ref,
        referrerId: other.id,
        ratePercent: ref.kind === 'PRODUCT' ? 8 : 1,
        clickId: randomUUID(),
      })),
  };
  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MarketItemService)
      .useValue(market)
      .overrideProvider(ResaleSaleService)
      .useValue(resale)
      .overrideProvider(ShopStockService)
      .useValue(shop)
      .overrideProvider(ShopStatsService)
      .useValue({ addSold: jest.fn(), addRating: jest.fn() })
      .overrideProvider(ReferralService)
      .useValue(referral)
      .compile();
    app = m.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    db = app.get(PrismaService);
    [buyer, seller, other] = await Promise.all([actor(), actor(), actor()]);
    addressId = (
      await db.address.create({
        data: {
          userId: buyer.id,
          label: 'Nhà',
          line1: 'Số 1',
          city: 'HCM',
          district: 'Quận 1',
          lat: 10,
          lng: 106,
        },
      })
    ).id;
  });
  afterAll(async () => {
    await app?.close();
  });
  const auth = (a: Actor) => ({ Authorization: 'Bearer ' + a.token });
  const path = '/api/v1/orders';
  const post = (url: string, items: CartLine[], a = buyer, key = randomUUID()) =>
    request(http)
      .post(path + url)
      .set(auth(a))
      .set('Idempotency-Key', key)
      .send({ addressId, items });
  const read = (url: string, a = buyer) =>
    request(http)
      .get(path + url)
      .set(auth(a));
  const checkout = async (items: CartLine[]) =>
    purchaseOrderSchema.parse((await post('', items).expect(201)).body);
  let seq = 10000000;
  function evidence(order: PurchaseOrder, amount = order.total) {
    const q = new URL(order.paymentUrl!).searchParams,
      txnRef = q.get('vnp_TxnRef')!,
      providerTxnNo = String(++seq);
    const params = {
      vnp_TmnCode: q.get('vnp_TmnCode')!,
      vnp_TxnRef: txnRef,
      vnp_Amount: String(amount * 100),
      vnp_TransactionNo: providerTxnNo,
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
    };
    const query = {
      ...params,
      vnp_SecureHash: signVnpParams(params, app.get(AppConfig).get('VNPAY_HASH_SECRET')),
    };
    return {
      ipn: () => request(http).get('/api/v1/payments/vnpay/ipn').query(query),
      back: () => request(http).get('/api/v1/payments/vnpay/return').query(query),
      sync: () =>
        app
          .get(PaymentSettlementService)
          .reconcile(txnRef, { outcome: 'paid', amount, providerTxnNo, code: '00' }),
    };
  }
  it('chặn địa chỉ sai chủ, trường giả và giá cũ', async () => {
    await post('/preview', [listing], other).expect(404);
    await post('', [Object.assign({}, listing, { price: 1 })]).expect(400);
    expect((await post('', [{ ...product, seenPrice: 1 }]).expect(409)).body.code).toBe(
      'ITEM_PRICE_CHANGED',
    );
  });
  it('giỏ theo chủ, tách loại hàng, trùng khóa, ba đường thu và hai ví', async () => {
    const cart = await request(http)
      .put(path + '/cart')
      .set(auth(buyer))
      .send(listing)
      .expect(200);
    await request(http)
      .delete(path + '/cart/' + cart.body[0].id)
      .set(auth(other))
      .expect(404);
    const items = [listing, product];
    const preview = orderPreviewSchema.parse((await post('/preview', items).expect(201)).body);
    expect(preview.total).toBe(6230000);
    const key = randomUUID();
    const o = purchaseOrderSchema.parse((await post('', items, buyer, key).expect(201)).body);
    expect((await post('', items, buyer, key)).body.id).toBe(o.id);
    expect(o.groups).toHaveLength(2);
    expect((await read('/cart')).body).toEqual([]);
    const id = o.groups[0].id;
    await read('/purchases/' + o.id, seller).expect(404);
    await read('/sales/' + id, other).expect(404);
    expect((await read('/sales/' + id, seller)).body.recipient).toBeNull();
    await evidence(o, 1).ipn();
    expect(await db.paymentMismatch.count({ where: { expectedAmount: o.total } })).toBe(1);
    const e = evidence(o);
    await Promise.all([e.ipn(), e.back(), e.sync()]);
    expect((await read('/sales/' + id, seller)).body.recipient.name).toBe('Người mua');
    // Đếm trong đúng đơn này: các bộ kiểm thử chạy nối tiếp trên cùng một database.
    const payment = { orderId: o.id };
    expect(await db.orderLedgerEntry.count({ where: { debit: 'GATEWAY', payment } })).toBe(1);
    const orderItem = { sellerOrder: { orderId: o.id } };
    expect(await db.commission.count({ where: { status: 'PENDING', orderItem } })).toBe(2);
    const expiry = app.get(ReportExpiryService);
    for (const group of o.groups) {
      await db.sellerOrder.update({
        where: { id: group.id },
        data: { status: 'DELIVERED', reportUntil: new Date(0) },
      });
      await Promise.all([
        expiry.expireIfDue(group.id, new Date()),
        expiry.expireIfDue(group.id, new Date()),
      ]);
    }
    const wallet = orderWalletSchema.parse((await read('/wallet', seller)).body);
    expect(wallet.sales.available).toBe(2216100 + 3395000);
    const affiliate = orderWalletSchema.parse((await read('/wallet', other)).body);
    expect(affiliate.commission.available).toBe(35000 + 199200);
    expect(affiliate.entries.every((i) => !i.sellerOrderId)).toBe(true);
  });

  it('hủy tranh với hết hạn, thu muộn không đụng tồn mới, hoàn lại cùng mã', async () => {
    const o = await checkout([product]);
    const expiry = app.get(HoldExpiryService);
    const now = new Date(o.holdUntil);
    await Promise.all([
      expiry.expireIfDue(o.id, now),
      request(http)
        .post(path + '/purchases/' + o.groups[0].id + '/cancel')
        .set(auth(buyer))
        .set('Idempotency-Key', randomUUID()),
    ]);
    await expiry.expireIfDue(o.id, now);
    const e = evidence(o);
    await Promise.all([e.ipn(), e.sync()]);
    expect(shop.giveBack).toHaveBeenCalledTimes(1);
    const r = await db.orderRefund.findFirstOrThrow({ where: { payment: { orderId: o.id } } });
    expect(r.amount).toBe(o.total);
    const refunds = app.get(OrderRefundService);
    const mock = jest
      .spyOn(app.get<PaymentProvider>(PAYMENT_PROVIDER), 'refund')
      .mockRejectedValueOnce(new Error())
      .mockResolvedValue('ok');
    await refunds.process(r.id, new Date(Date.now() + 1000));
    await Promise.all([1, 2].map(() => refunds.process(r.id, new Date(Date.now() + 360000))));
    expect(mock.mock.calls.map(([p]) => p.refundId)).toEqual([r.id, r.id]);
    mock.mockRestore();
    expect((await db.orderPayment.findUniqueOrThrow({ where: { orderId: o.id } })).status).toBe(
      'REFUNDED',
    );
  });
  it('cổng từ chối hoàn thì admin bấm hoàn lại, cùng mã và chỉ một lần', async () => {
    const o = await checkout([product]);
    const id = o.groups[0].id;
    await evidence(o).ipn();
    await request(http)
      .post(path + '/purchases/' + id + '/cancel')
      .set(auth(buyer))
      .set('Idempotency-Key', randomUUID())
      .expect(201);
    const refunds = app.get(OrderRefundService);
    const mock = jest
      .spyOn(app.get<PaymentProvider>(PAYMENT_PROVIDER), 'refund')
      .mockRejectedValueOnce(new GatewayRefundRejectedError())
      .mockResolvedValue('ok');
    const where = { sellerOrderId: id };
    const refund = await db.orderRefund.findUniqueOrThrow({ where });
    const later = () => new Date(Date.now() + 1000);
    await refunds.process(refund.id, later());
    expect((await db.orderRefund.findUniqueOrThrow({ where })).status).toBe('FAILED');

    const admin = await actor('ADMIN');
    const retry = (who: Actor) =>
      request(http)
        .post(`/api/v1/admin/orders/${id}/retry-refund`)
        .set(auth(who))
        .set('Idempotency-Key', randomUUID());
    await retry(buyer).expect(403);
    await retry(admin).expect(201);
    await retry(admin).expect(409);
    await refunds.process(refund.id, later());
    expect(mock.mock.calls.map(([input]) => input.refundId)).toEqual([refund.id, refund.id]);
    mock.mockRestore();
    expect((await db.orderRefund.findUniqueOrThrow({ where })).status).toBe('SUCCEEDED');
  });
  it('khóa tiền khi trả, hoàn lỗi trừ phí giao hai chiều đúng một lần', async () => {
    const o = await checkout([product]),
      id = o.groups[0].id;
    await evidence(o).ipn();
    await db.sellerOrder.update({
      where: { id },
      data: { status: 'DELIVERED', reportUntil: new Date(Date.now() + 60000) },
    });
    const money = app.get(OrderMoneyService);
    await db.$transaction(async (tx) => {
      await money.holdForReturn(id, tx);
      await tx.returnRequest.create({
        data: {
          sellerOrderId: id,
          status: 'REFUNDING',
          reason: 'DEFECT',
          note: 'Lỗi',
          photoKeys: ['key'],
          respondBy: new Date(),
        },
      });
    });
    await app.get(ReportExpiryService).expireIfDue(id, new Date(Date.now() + 120000));
    await Promise.all(
      [1, 2].map(() =>
        db.$transaction((tx) => money.refund(id, { reason: 'DEFECT', restock: false }, tx)),
      ),
    );
    expect((await db.orderRefund.findUniqueOrThrow({ where: { sellerOrderId: id } })).amount).toBe(
      o.total,
    );
    const costs = await db.orderLedgerEntry.findMany({
      where: { sellerOrderId: id, debit: 'SELLER' },
    });
    expect(costs.reduce((n, x) => n + x.amount, 0)).toBe(100000);
    expect(
      await db.commission.count({
        where: { orderItem: { sellerOrderId: id }, status: 'CANCELLED' },
      }),
    ).toBe(1);
  });
  it('hai lần đặt cùng khóa, lỗi outbox hủy cả thu, thử lại mới hoàn tất', async () => {
    const key = randomUUID();
    const calls = await Promise.all([
      post('', [product], buyer, key),
      post('', [product], buyer, key),
    ]);
    expect(calls.some((c) => c.status === 201)).toBe(true);
    expect(calls.every((c) => c.status === 201 || c.body.code === 'IDEMPOTENCY_IN_PROGRESS')).toBe(
      true,
    );
    expect(await db.order.count({ where: { buyerId: buyer.id, idempotencyKey: key } })).toBe(1);
    const order = purchaseOrderSchema.parse(calls.find((c) => c.status === 201)!.body);
    const id = order.groups[0].id;
    const e = evidence(order);
    const outbox = app.get(OutboxService);
    const original = outbox.enqueue.bind(outbox);
    const failure = jest.spyOn(outbox, 'enqueue').mockImplementation(async (tx, event) => {
      if (event.type === 'orders.paid') throw new Error('rollback');
      await original(tx, event);
    });
    try {
      await expect(e.sync()).rejects.toThrow('rollback');
    } finally {
      failure.mockRestore();
    }
    expect(await db.orderLedgerEntry.count({ where: { payment: { orderId: order.id } } })).toBe(0);
    expect(await db.orderStatusHistory.count({ where: { sellerOrderId: id } })).toBe(1);
    expect((await db.sellerOrder.findUniqueOrThrow({ where: { id } })).status).toBe(
      'PENDING_PAYMENT',
    );
    await e.sync();
    await db.sellerOrder.update({
      where: { id },
      data: { status: 'DELIVERED', reportUntil: new Date(Date.now() + 60000) },
    });
    const api = (a: Actor) =>
      request(http)
        .post(path + '/purchases/' + id + '/confirm')
        .set(auth(a))
        .set('Idempotency-Key', randomUUID());
    await api(other).expect(404);
    await api(buyer).expect(201);
    await api(buyer).expect(201);
    expect(
      await db.orderLedgerEntry.count({ where: { sellerOrderId: id, credit: 'SELLER' } }),
    ).toBe(1);
  });
  it('IPN sau hạn trước worker: nhả ngay, chỉ tạo một khoản hoàn đủ', async () => {
    const o = await checkout([product]);
    await db.order.update({ where: { id: o.id }, data: { holdUntil: new Date(0) } });
    const e = evidence(o);
    await e.back().expect(200);
    await e.ipn();
    const rows = await db.orderRefund.findMany({ where: { payment: { orderId: o.id } } });
    expect(rows.map((r) => r.amount)).toEqual([o.total]);
    expect((await read('/sales/' + o.groups[0].id, seller)).body.recipient).toBeNull();
  });
  it.each(['CHANGE_OF_MIND', 'DAMAGED_IN_TRANSIT'] as const)(
    'phân bổ tiền khi %s',
    async (reason) => {
      const order = await checkout([product]),
        id = order.groups[0].id;
      await evidence(order).sync();
      const money = app.get(OrderMoneyService);
      await db.$transaction(async (tx) => {
        await tx.sellerOrder.update({
          where: { id },
          data: { status: 'DELIVERED', reportUntil: new Date(Date.now() + 60000) },
        });
        await money.holdForReturn(id, tx);
        await tx.returnRequest.create({
          data: {
            sellerOrderId: id,
            reason,
            note: 'Kiểm tra',
            photoKeys: ['key'],
            status: 'REFUNDING',
            respondBy: new Date(),
          },
        });
        await money.refund(id, { reason, restock: false }, tx);
      });
      const entries = await db.orderLedgerEntry.findMany({ where: { sellerOrderId: id } });
      expect(entries.filter((e) => e.debit === 'ESCROW').reduce((n, e) => n + e.amount, 0)).toBe(
        order.total,
      );
      expect(entries.find((e) => e.credit === 'REFUND_PAYABLE')?.amount).toBe(
        reason === 'CHANGE_OF_MIND' ? 2440000 : order.total,
      );
      if (reason === 'DAMAGED_IN_TRANSIT') {
        expect(entries.find((e) => e.credit === 'SELLER')?.amount).toBe(2490000);
        expect(entries.find((e) => e.debit === 'PLATFORM_EXPENSE')?.amount).toBe(100000);
      }
    },
  );
  it('tranh một tin, người thắng hết giữ, người còn lại mua trước IPN muộn', async () => {
    const used: CartLine = { ...listing, ref: { ...listing.ref, id: randomUUID() } };
    const second = await db.address.create({
      data: {
        userId: other.id,
        label: 'Nhà',
        line1: 'Số 2',
        city: 'HCM',
        district: 'Quận 1',
        lat: 10,
        lng: 106,
      },
    });
    const buy = (a: Actor) =>
      request(http)
        .post(path)
        .set(auth(a))
        .set('Idempotency-Key', randomUUID())
        .send({ addressId: a === buyer ? addressId : second.id, items: [used] });
    const pair = await Promise.all([buy(buyer), buy(other)]);
    expect(pair.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(pair.find((r) => r.status === 409)!.body.code).toBe('ITEM_UNAVAILABLE');
    const old = purchaseOrderSchema.parse(pair.find((r) => r.status === 201)!.body);
    await app.get(HoldExpiryService).expireIfDue(old.id, new Date(old.holdUntil));
    const winner = pair[0].status === 201 ? other : buyer;
    const fresh = purchaseOrderSchema.parse((await buy(winner).expect(201)).body);
    await evidence(old).ipn();
    const active = await db.reservation.findMany({
      where: { listingId: used.ref.id, status: 'HELD' },
      include: { orderItem: true },
    });
    expect(active.map((r) => r.orderItem.sellerOrderId)).toEqual([fresh.groups[0].id]);
    expect(
      await db.orderRefund.count({ where: { payment: { orderId: old.id }, amount: old.total } }),
    ).toBe(1);
    await evidence(fresh).sync();
    const id = fresh.groups[0].id;
    const money = app.get(OrderMoneyService);
    await db.$transaction(async (tx) => {
      await tx.sellerOrder.update({
        where: { id },
        data: { status: 'DELIVERED', reportUntil: new Date(Date.now() + 60000) },
      });
      await money.holdForReturn(id, tx);
      await tx.returnRequest.create({
        data: {
          sellerOrderId: id,
          reason: 'DAMAGED_IN_TRANSIT',
          note: 'Hỏng khi giao',
          photoKeys: ['key'],
          status: 'REFUNDING',
          respondBy: new Date(),
        },
      });
      await money.refund(id, { reason: 'DAMAGED_IN_TRANSIT', restock: false }, tx);
    });
    const rows = await db.orderLedgerEntry.findMany({ where: { sellerOrderId: id } });
    expect(rows.find((r) => r.credit === 'SELLER')?.amount).toBe(3500000);
    expect(rows.filter((r) => r.credit === 'CARRIER').reduce((s, r) => s + r.amount, 0)).toBe(
      240000,
    );
    expect(rows.find((r) => r.debit === 'PLATFORM_EXPENSE')?.amount).toBeGreaterThan(0);
  });
  it('đơn đang giữ chưa thanh toán chỉ có người mua hủy được', async () => {
    const o = await checkout([product]);
    const cancel = (a: Actor) =>
      request(http)
        .post(path + '/purchases/' + o.groups[0].id + '/cancel')
        .set(auth(a))
        .set('Idempotency-Key', randomUUID());
    await cancel(seller).expect(404);
    await cancel(buyer).expect(201);
    await cancel(buyer).expect(201);
    expect((await read('/purchases/' + o.id)).body.paymentStatus).toBe('CANCELLED');
    expect(
      await db.reservation.count({
        where: { orderItem: { sellerOrderId: o.groups[0].id }, status: 'RELEASED' },
      }),
    ).toBe(1);
  });
});
