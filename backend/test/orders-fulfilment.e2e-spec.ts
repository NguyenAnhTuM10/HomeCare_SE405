// E2E sau thanh toán: HTTP, khóa PostgreSQL và idempotency thật, thay cổng tiền của M1.
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ServerEvent, sellerOrderViewSchema } from '@homecare/shared';
import request from 'supertest';
import sharp from 'sharp';
import { OutboxService } from '../src/common/outbox/outbox.service';
import { AppModule } from '../src/app.module';
import { TokenService } from '../src/modules/identity';
import { configureApp } from '../src/bootstrap';
import { AppConfig } from '../src/common/config/app-config';
import { PrismaService, type DbClient } from '../src/common/prisma/prisma.service';
import { StorageService } from '../src/infra/storage';
import { OrderMoneyService } from '../src/modules/orders';
import { FulfilmentWorker } from '../src/modules/orders/processor/fulfilment-worker';
import { FulfilmentRepository } from '../src/modules/orders/repository/fulfilment.repository';
import { OrderRepository } from '../src/modules/orders/repository/order.repository';
import { ShippingService } from '../src/modules/orders/service/shipping.service';
import { ReturnService } from '../src/modules/orders/service/return.service';
import { ShopStatsService } from '../src/modules/shop';

type Actor = { id: string; token: string };
async function createActor(
  app: NestExpressApplication,
  role: 'ADMIN' | 'CUSTOMER',
): Promise<Actor> {
  const { id } = await app.get(PrismaService).user.create({
    data: {
      email: randomUUID() + '@example.org',
      role,
      fullName: 'Test',
      passwordHash: 'unused',
    },
  });
  return { id, token: await app.get(TokenService).signAccessToken({ id, role }, randomUUID()) };
}
const photos = new Map<string, Buffer>();
const storage: Pick<StorageService, 'putOnce' | 'head' | 'read'> = {
  async putOnce(key, _type, bytes) {
    photos.set(key, bytes);
  },
  async head(key) {
    const bytes = photos.get(key);
    return bytes ? { size: bytes.length, contentType: 'image/jpeg' } : null;
  },
  async read(key) {
    return photos.get(key)!;
  },
};

const ratings = { addRating: jest.fn() };
const money: Pick<OrderMoneyService, 'holdForReturn' | 'resume' | 'release' | 'refund'> = {
  async holdForReturn(id, tx) {
    await tx.sellerOrder.update({ where: { id }, data: { heldForReturn: true } });
  },
  async resume(id, tx) {
    await tx.sellerOrder.update({ where: { id }, data: { heldForReturn: false } });
  },
  async release(id, tx) {
    await tx.sellerOrder.update({ where: { id }, data: { status: 'COMPLETED' } });
  },
  refund: jest.fn(async (id: string, _plan, tx: DbClient) => {
    await tx.sellerOrder.update({ where: { id }, data: { status: 'RETURNED' } });
  }),
};

describe('Đơn sau thanh toán', () => {
  let app: NestExpressApplication, http: Server, db: PrismaService;
  let buyer: Actor, seller: Actor, other: Actor, stranger: Actor, admin: Actor;
  let demo = false;
  let photoKey: string;
  beforeAll(async () => {
    // App thật; chỉ thay cổng tiền, kho ảnh và số liệu shop để ca kiểm nhìn thẳng vào giao và trả hàng.
    const ref = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OrderMoneyService)
      .useValue(money)
      .overrideProvider(StorageService)
      .useValue(storage)
      .overrideProvider(ShopStatsService)
      .useValue(ratings)
      .compile();
    app = ref.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    db = app.get(PrismaService);
    const config = app.get(AppConfig),
      get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation((key) => (key === 'DEMO_TOOLS' ? demo : get(key)));
    [buyer, seller, other, stranger, admin] = await Promise.all([
      createActor(app, 'CUSTOMER'),
      createActor(app, 'CUSTOMER'),
      createActor(app, 'CUSTOMER'),
      createActor(app, 'CUSTOMER'),
      createActor(app, 'ADMIN'),
    ]);
    const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'blue' } })
      .jpeg()
      .toBuffer();
    const res = await post(buyer, 'orders/photos').attach('photo', jpeg, 'loi.jpg').expect(201);
    photoKey = res.body.photoKey;
  });
  afterEach(() => {
    demo = false;
    jest.clearAllMocks();
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await app?.close();
  });

  function post(who: Actor, path: string, key: string = randomUUID()) {
    return request(http)
      .post('/api/v1/' + path)
      .set('Authorization', 'Bearer ' + who.token)
      .set('Idempotency-Key', key);
  }
  function get(who: Actor, path: string) {
    return request(http)
      .get('/api/v1/' + path)
      .set('Authorization', 'Bearer ' + who.token);
  }
  const open = (id: string, who = buyer, reason = 'DEFECT') =>
    post(who, 'orders/purchases/' + id + '/returns').send({
      reason,
      note: 'Hỏng',
      photoKeys: [photoKey],
    });
  const confirm = (id: string) => post(buyer, 'orders/purchases/' + id + '/confirm').send({});
  const reply = (id: string, action: string, who = seller) =>
    post(who, 'orders/sales/' + id + '/returns').send({ action, note: 'Đã kiểm tra' });
  const advance = (id: string) => post(admin, 'admin/orders/' + id + '/advance').send({});
  const accelerate = (id: string, deadline: string) =>
    post(admin, 'admin/orders/' + id + '/accelerate').send({ deadline });
  const read = (id: string) =>
    db.sellerOrder.findUniqueOrThrow({ where: { id }, include: { returnRequest: true } });

  async function paid(delivered = true) {
    const now = new Date(),
      until = new Date(+now + 86400000);
    const order = await db.order.create({
      data: {
        buyerId: buyer.id,
        total: 125000,
        holdUntil: until,
        idempotencyKey: randomUUID(),
        fingerprint: randomUUID(),
        address: { name: 'Mai', addressText: '12 Nguyễn Trãi' },
        orderPayment: {
          create: {
            amount: 125000,
            status: 'SUCCEEDED',
            paidAt: now,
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
            subtotal: 100000,
            shipping: 25000,
            protection: 0,
            platformFee: 3000,
            sellerNet: 97000,
            total: 125000,
            status: delivered ? 'DELIVERED' : 'AWAITING_PICKUP',
            deliveredAt: delivered ? now : null,
            reportUntil: delivered ? until : null,
            trackingNo: delivered ? randomUUID() : null,
            shipmentEvents: delivered ? { create: { stage: 'DELIVERED' } } : undefined,
            orderItems: {
              create: {
                productId: randomUUID(),
                variantId: randomUUID(),
                title: 'Đèn',
                category: 'DECOR',
                qty: 1,
                unitPrice: 100000,
              },
            },
          },
        },
      },
      include: { sellerOrders: true, orderPayment: true },
    });
    const id = order.sellerOrders[0].id;
    await db.orderLedgerEntry.create({
      data: {
        paymentId: order.orderPayment!.id,
        sellerOrderId: id,
        sourceKey: randomUUID(),
        amount: 125000,
        debit: 'GATEWAY',
        credit: 'ESCROW',
      },
    });
    return id;
  }

  it('404 với người lạ và người bán khác, kể cả khi dùng khóa ảnh của người mua', async () => {
    const id = await paid(false);
    await db.sellerOrder.update({ where: { id: await paid() }, data: { sellerId: other.id } });
    for (const who of [other, stranger]) {
      await get(who, 'orders/shipments/' + id).expect(404);
      await post(who, 'orders/sales/' + id + '/handover')
        .send({})
        .expect(404);
      await open(id, who).expect(404);
      await reply(id, 'ACCEPT', who).expect(404);
      await post(who, 'orders/purchases/' + id + '/confirm')
        .send({})
        .expect(404);
    }
  });

  it('bấm lại bàn giao, worker đi một chặng, admin đi tiếp và đối chiếu sổ', async () => {
    demo = true;
    const id = await paid(false),
      key = randomUUID();
    const handover = () => post(seller, 'orders/sales/' + id + '/handover', key).send({});
    const first = await handover().expect(201);
    const view = sellerOrderViewSchema.parse(first.body);
    expect(view.trackingNo).toBeTruthy();
    expect(view.recipient?.name).toBe('Mai');
    await handover().expect(201).expect('Idempotent-Replayed', 'true');
    await db.orderStatusHistory.updateMany({
      where: { sellerOrderId: id },
      data: { createdAt: new Date(Date.now() - 7300000) },
    });
    const worker = new FulfilmentWorker(
      app.get(OrderRepository),
      app.get(FulfilmentRepository),
      app.get(ShippingService),
      app.get(ReturnService),
    );
    await Promise.all([worker.runOnce(), worker.runOnce()]);
    await advance(id).expect(201);
    await advance(id).expect(201);
    const { body } = await get(admin, 'admin/orders/' + id).expect(200);
    expect(body.order.events.map((e: { stage: string }) => e.stage)).toEqual([
      'PICKED_UP',
      'IN_TRANSIT',
      'DELIVERED',
    ]);
    expect(body.history).toHaveLength(4);
    expect(body.ledger).toHaveLength(1);
    expect(
      await db.outboxEvent.count({ where: { aggregateId: id, type: ServerEvent.ORDER_UPDATED } }),
    ).toBe(8);
    await get(other, 'admin/orders/' + id).expect(403);
  });

  it('chỉ đọc được ảnh của đúng đơn và hai bên, admin có quyền đối chiếu', async () => {
    const id = await paid(),
      second = await paid();
    await open(id).expect(201);
    const photoId = photoKey.split('/').pop()!.replace('.jpg', '');
    const path = (orderId: string) => 'orders/' + orderId + '/photos/' + photoId;
    await get(stranger, path(id)).expect(404);
    await get(seller, path(second)).expect(404);
    await get(seller, path(id)).expect(200).expect('Content-Type', 'image/jpeg');
    await get(admin, path(id)).expect(200);
    await post(buyer, 'orders/purchases/' + second + '/returns')
      .send({ reason: 'DEFECT', note: 'Lỗi', photoKeys: ['orders/foreign.jpg'] })
      .expect(400);
    expect((await read(second)).heldForReturn).toBe(false);
  });

  it('người bán đồng ý đổi ý, admin chỉ nhận thay sau khi hàng về', async () => {
    demo = true;
    const id = await paid();
    await post(buyer, 'orders/purchases/' + id + '/returns')
      .send({ reason: 'CHANGE_OF_MIND', note: 'Đổi ý', photoKeys: [photoKey] })
      .expect(201);
    await reply(id, 'ACCEPT').expect(201);
    const receive = () =>
      post(admin, 'admin/orders/' + id + '/resolve').send({
        action: 'CONFIRM_RECEIPT',
        note: 'Đã kiểm tra',
      });
    await receive().expect(409);
    await advance(id).expect(201);
    await receive().expect(201);
    expect(money.refund).toHaveBeenCalledWith(
      id,
      { reason: 'CHANGE_OF_MIND', restock: true },
      expect.anything(),
    );
  });

  it('bác tranh chấp thì gỡ giữ, quá hạn báo lỗi mới nhả', async () => {
    demo = true;
    const id = await paid();
    await open(id).expect(201);
    await reply(id, 'DISPUTE').expect(201);
    await accelerate(id, 'REPORT').expect(409);
    await post(admin, 'admin/orders/' + id + '/resolve')
      .send({ action: 'REJECT', note: 'Sai bằng chứng' })
      .expect(201);
    expect(await read(id)).toMatchObject({ heldForReturn: false, status: 'DELIVERED' });
    await accelerate(id, 'REPORT').expect(201);
    expect((await read(id)).status).toBe('COMPLETED');
  });

  it('lỗi outbox phải rollback bàn giao, lịch sử và audit', async () => {
    const id = await paid(false);
    const spy = jest
      .spyOn(app.get(OutboxService), 'enqueue')
      .mockRejectedValueOnce(new Error('test rollback'));
    try {
      await post(seller, 'orders/sales/' + id + '/handover')
        .send({})
        .expect(500);
    } finally {
      spy.mockRestore();
    }
    expect(await read(id)).toMatchObject({ status: 'AWAITING_PICKUP', trackingNo: null });
    expect(await db.orderStatusHistory.count({ where: { sellerOrderId: id } })).toBe(0);
    expect(await db.auditLog.count({ where: { entityId: id } })).toBe(0);
  });

  it('mở trả và xác nhận cùng lúc chỉ một thao tác thắng', async () => {
    const id = await paid();
    const results = await Promise.all([open(id), confirm(id)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const row = await read(id);
    expect(row.heldForReturn).toBe(row.returnRequest !== null);
    expect(row.status).toBe(row.heldForReturn ? 'DELIVERED' : 'COMPLETED');
  });

  it('hai lần xác nhận và đánh giá không cộng điểm hai lần', async () => {
    const id = await paid();
    await confirm(id).expect(201);
    // Bấm lại nhận cùng kết quả, không nhả tiền thêm lần nào.
    await confirm(id).expect(201);
    const review = () => post(buyer, 'orders/purchases/' + id + '/review').send({ rating: 5 });
    await review().expect(201);
    await review().expect(409);
    expect(ratings.addRating).toHaveBeenCalledTimes(1);
  });

  it('hỏng khi giao lên thẳng admin, người bán không tự gật để nhận tiền đền', async () => {
    const id = await paid();
    const { body } = await open(id, buyer, 'DAMAGED_IN_TRANSIT').expect(201);
    expect(body.status).toBe('REVIEWING');
    await reply(id, 'ACCEPT').expect(409);
    expect((await read(id)).returnRequest?.status).toBe('REVIEWING');
  });

  it('người bán im lặng quá 48h thì chuyển admin, chỉ hoàn một lần sau khi hàng về', async () => {
    demo = true;
    const id = await paid();
    await open(id).expect(201);
    await open(id).expect(409);
    await confirm(id).expect(409);
    await accelerate(id, 'RESPONSE').expect(201);
    expect((await read(id)).returnRequest?.status).toBe('REVIEWING');
    await post(admin, 'admin/orders/' + id + '/resolve')
      .send({ action: 'APPROVE', note: 'Đúng lỗi' })
      .expect(201);
    await reply(id, 'RECEIVED').expect(409);
    await advance(id).expect(201);
    await reply(id, 'RECEIVED').expect(201);
    await reply(id, 'RECEIVED').expect(409);
    expect(money.refund).toHaveBeenCalledTimes(1);
  });

  it('tắt tua nhanh trả 404 trước khi đọc key, bật chỉ admin và đúng một đơn', async () => {
    const id = await paid(),
      second = await paid();
    await post(admin, 'admin/orders/' + id + '/advance')
      .send({})
      .unset('Idempotency-Key')
      .expect(404);
    await accelerate(id, 'REPORT').expect(404);
    demo = true;
    await post(buyer, 'admin/orders/' + id + '/accelerate')
      .send({ deadline: 'REPORT' })
      .expect(403);
    await accelerate(id, 'REPORT').expect(201);
    expect((await read(id)).status).toBe('COMPLETED');
    expect((await read(second)).status).toBe('DELIVERED');
    expect(
      await db.auditLog.count({
        where: { actorId: admin.id, entityId: id, action: 'DEMO_ACCELERATE' },
      }),
    ).toBe(1);
  });
});
