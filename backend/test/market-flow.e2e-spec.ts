/**
 * E2E cả mạch của Chợ (docs/specs/market.md): mở shop, đăng bài gắn món, người khác mua qua bài, giao hàng bằng tua nhanh,
 * tiền về shop và hoa hồng về người đăng; rồi trả hàng thì hoa hồng bị hủy. Mọi module là thật, chỉ thay kho ảnh.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  adminOrderDetailSchema,
  affiliateDashboardSchema,
  directThreadSchema,
  itemPromoterListSchema,
  communityPostSchema,
  marketAlternativesSchema,
  marketPageSchema,
  orderWalletSchema,
  purchaseOrderSchema,
  showcasePageSchema,
  signVnpParams,
  socialProfileSchema,
  type CartLine,
  type PurchaseOrder,
} from '@homecare/shared';
import request from 'supertest';
import sharp from 'sharp';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppConfig } from '../src/common/config/app-config';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { StorageService } from '../src/infra/storage';
import { TokenService } from '../src/modules/identity';
import { MarketInterestService } from '../src/modules/market';
import { OrderEventsListener } from '../src/modules/orders/listener/order-events.listener';
import { OrderPaymentRepository } from '../src/modules/orders/repository/order-payment.repository';
import type { RealtimeEmitter } from '../src/modules/realtime';
import { addFollowers } from './creator-fixture';

type Actor = { id: string; token: string };
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

describe('Cả mạch Chợ nhà cửa (e2e)', () => {
  let app: NestExpressApplication, http: Server, db: PrismaService, jpeg: Buffer;
  let shopOwner: Actor, creator: Actor, buyer: Actor, admin: Actor, stranger: Actor;
  let addressId: string;
  const files = new Map<string, Buffer>();
  const storage: Pick<StorageService, 'putOnce' | 'head' | 'read'> = {
    putOnce: async (key, _type, bytes) => void files.set(key, bytes),
    head: async (key) =>
      files.has(key) ? { size: files.get(key)!.length, contentType: 'image/jpeg' } : null,
    read: async (key) => files.get(key)!,
  };

  const actor = async (fullName: string, role: 'CUSTOMER' | 'ADMIN' = 'CUSTOMER') => {
    const { id } = await db.user.create({
      data: { email: `${randomUUID()}@example.org`, fullName, role, passwordHash: 'unused' },
    });
    return { id, token: await app.get(TokenService).signAccessToken({ id, role }, randomUUID()) };
  };
  const address = async (userId: string, district: string) =>
    (
      await db.address.create({
        data: { userId, label: 'Nhà', line1: '1 Lê Lợi', city: 'HCM', district, lat: 10, lng: 106 },
      })
    ).id;
  const call = (who: Actor, method: Method, path: string) =>
    request(http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${who.token}`)
      .set('Idempotency-Key', randomUUID());
  const upload = async (who: Actor, path: string) =>
    (await call(who, 'post', path).attach('photo', jpeg, 'a.jpg').expect(201)).body.photoKey;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue(storage)
      .compile();
    app = module.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    db = app.get(PrismaService);
    const config = app.get(AppConfig);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation((key) => (key === 'DEMO_TOOLS' ? true : get(key)));
    jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'white' } })
      .jpeg()
      .toBuffer();
    [shopOwner, creator, buyer, admin, stranger] = await Promise.all([
      actor('Phạm Gia Minh'),
      actor('Trần Hà Linh'),
      actor('Nguyễn Minh Khang'),
      actor('Quản trị', 'ADMIN'),
      actor('Người Lạ'),
    ]);
    addressId = await address(buyer.id, 'Quận 7');
    await addFollowers(db, creator.id);
  });
  afterAll(async () => {
    await app?.close();
  });

  async function openShop() {
    const pickup = await address(shopOwner.id, 'Quận 7');
    const application = await call(shopOwner, 'post', '/shops/applications')
      .send({
        name: 'Nhà Sạch',
        description: 'Đồ vệ sinh cho căn hộ',
        addressId: pickup,
        categories: ['SMALL_ELECTRIC'],
      })
      .expect(201);
    const decision = `/admin/shops/applications/${application.body.id}/decision`;
    await call(shopOwner, 'post', decision).send({ approve: true }).expect(403);
    await call(admin, 'post', decision).send({ approve: true }).expect(200);
  }

  async function sellRobot(stock: number) {
    const photoKeys = [await upload(shopOwner, '/shops/photos')];
    const { body } = await call(shopOwner, 'post', '/shops/my/products')
      .send({
        title: 'Robot hút bụi Lumi R2',
        category: 'SMALL_ELECTRIC',
        brand: 'Lumi',
        model: 'R2',
        description: 'Hút và lau cùng lúc, tự về dock.',
        photoKeys,
        commissionPercent: 8,
        variants: [{ label: 'Trắng', price: 2_490_000, stock }],
      })
      .expect(201);
    // Cùng bộ lọc với Cộng đồng: sửa tên thành hàng cấm bị từ chối.
    const banned = await call(shopOwner, 'patch', `/shops/my/products/${body.id}`)
      .send({ title: 'Bán pháo nổ dịp Tết' })
      .expect(422);
    expect(banned.body.code).toBe('CONTENT_BLOCKED');
    await call(shopOwner, 'patch', `/shops/my/products/${body.id}/status`)
      .send({ status: 'ACTIVE' })
      .expect(200);
    const line: CartLine = {
      ref: { kind: 'PRODUCT', id: body.id },
      variantId: body.variants[0].id,
      qty: 1,
      seenPrice: 2_490_000,
    };
    return line;
  }

  /** Bài của người sáng tạo có gắn món; trả về id bài. */
  async function recommend(line: CartLine) {
    const { body } = await call(creator, 'post', '/community/posts')
      .send({ body: 'Con này hút sạch lắm, nhà nuôi mèo nên thử.', item: line.ref })
      .expect(201);
    const post = communityPostSchema.parse(body);
    expect(post.affiliate).toBe(true);
    expect(post.item).toMatchObject({ availability: 'AVAILABLE', commissionPercent: 8 });
    expect(post.item!.seller).toMatchObject({ name: 'Nhà Sạch' });
    return post.id;
  }

  async function buy(line: CartLine) {
    await call(buyer, 'put', '/orders/cart').send(line).expect(200);
    const { body } = await call(buyer, 'post', '/orders')
      .send({ addressId, items: [line] })
      .expect(201);
    const order = purchaseOrderSchema.parse(body);
    await pay(order);
    return order;
  }

  let transaction = 30_000_000;
  async function pay(order: PurchaseOrder) {
    const query = new URL(order.paymentUrl!).searchParams;
    const params = {
      vnp_TmnCode: query.get('vnp_TmnCode')!,
      vnp_TxnRef: query.get('vnp_TxnRef')!,
      vnp_Amount: String(order.total * 100),
      vnp_TransactionNo: String(++transaction),
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
    };
    const vnp_SecureHash = signVnpParams(params, app.get(AppConfig).get('VNPAY_HASH_SECRET'));
    const paid = await request(http)
      .get('/api/v1/payments/vnpay/ipn')
      .query({ ...params, vnp_SecureHash });
    expect(paid.body.RspCode).toBe('00');
    const back = await request(http)
      .get('/api/v1/payments/vnpay/return')
      .query({ ...params, vnp_SecureHash });
    expect(back.text).toContain(`homecare://customer/market/orders/${order.id}`);
  }

  /** Worker nghe đúng sự kiện mà luồng tiền vừa ghi; thêm giỏ và mua đều thành tín hiệu gợi ý của người mua. */
  async function expectBuyerSignals(orderId: string, line: CartLine) {
    const event = await db.outboxEvent.findFirstOrThrow({
      where: { type: 'orders.paid', payload: { path: ['orderId'], equals: orderId } },
    });
    const listener = new OrderEventsListener(
      {} as RealtimeEmitter,
      app.get(OrderPaymentRepository),
      app.get(MarketInterestService),
    );
    await listener.onPaid(event.payload);
    const signals = await db.marketSignal.findMany({
      where: { userId: buyer.id, itemId: line.ref.id },
      orderBy: { type: 'asc' },
    });
    expect(signals).toMatchObject([
      { type: 'CART', category: 'SMALL_ELECTRIC', price: 2_490_000 },
      { type: 'PURCHASE', category: 'SMALL_ELECTRIC', price: 2_490_000 },
    ]);
  }

  /** Bàn giao, lấy hàng, trên đường, tới nơi: bốn lần bấm tua nhanh. */
  async function deliver(sellerOrderId: string) {
    for (let step = 0; step < 4; step++)
      await call(admin, 'post', `/admin/orders/${sellerOrderId}/advance`).send({}).expect(201);
  }
  const walletOf = async (who: Actor) =>
    orderWalletSchema.parse((await call(who, 'get', '/orders/wallet').expect(200)).body);

  it('từ bài viết tới hoa hồng, rồi trả hàng thì hủy hoa hồng', async () => {
    await openShop();
    const robot = await sellRobot(5);
    const postId = await recommend(robot);

    // Người mua bấm món từ bài rồi mua: đúng ví dụ mục 6.7 của spec.
    const source = { type: 'POST', postId };
    await call(buyer, 'post', '/social/clicks').send({ item: robot.ref, source }).expect(204);
    const first = await buy(robot);
    expect(first.total).toBe(2_540_000);
    expect(first.groups[0].seller).toMatchObject({ name: 'Nhà Sạch' });
    expect(JSON.stringify(first)).not.toContain(shopOwner.id);
    expect((await walletOf(creator)).commission).toEqual({ available: 0, pending: 199_200 });
    await expectBuyerSignals(first.id, robot);

    const id = first.groups[0].id;
    await call(stranger, 'get', `/orders/sales/${id}`).expect(404);
    await call(buyer, 'post', `/admin/orders/${id}/advance`).send({}).expect(403);
    await deliver(id);
    await call(buyer, 'post', `/orders/purchases/${id}/confirm`).expect(201);
    // Bấm lại không nhả tiền lần hai.
    await call(buyer, 'post', `/orders/purchases/${id}/confirm`).expect(201);
    expect((await walletOf(shopOwner)).sales).toEqual({ available: 2_216_100, pending: 0 });
    expect((await walletOf(creator)).commission).toEqual({ available: 199_200, pending: 0 });
    await call(buyer, 'post', `/orders/purchases/${id}/review`).send({ rating: 5 }).expect(201);

    const detail = adminOrderDetailSchema.parse(
      (await call(admin, 'get', `/admin/orders/${id}`).expect(200)).body,
    );
    const released = detail.ledger.filter((entry) => entry.debit === 'ESCROW');
    expect(released.reduce((sum, entry) => sum + entry.amount, 0)).toBe(2_540_000);
    const product = await db.shopProduct.findUniqueOrThrow({
      where: { id: robot.ref.id },
      include: { variants: true },
    });
    expect(product).toMatchObject({ soldCount: 1, ratingCount: 1, ratingSum: 5 });
    expect(product.variants[0].available).toBe(4);

    // Trang quản lý tiếp thị chỉ có số liệu của chính người gọi.
    const affiliateOf = async (who: Actor) =>
      affiliateDashboardSchema.parse(
        (await call(who, 'get', '/orders/affiliate').expect(200)).body,
      );
    expect(await affiliateOf(creator)).toMatchObject({
      isCreator: true,
      clicks: 1,
      orders: 1,
      commission: { available: 199_200, pending: 0 },
      items: [
        { item: { ref: robot.ref }, clicks: 1, orders: 1, earned: 199_200, showcaseId: null },
      ],
    });
    expect(await affiliateOf(buyer)).toEqual({
      followerCount: 0,
      isCreator: false,
      clicks: 0,
      orders: 0,
      commission: { available: 0, pending: 0 },
      items: [],
    });
    await call(admin, 'get', '/orders/affiliate').expect(403);

    // Chủ shop thấy ai đang giới thiệu món của mình; người khác hỏi món đó thì nhận 404.
    const promoters = `/orders/affiliate/promoters?kind=PRODUCT&id=${robot.ref.id}`;
    const { body: list } = await call(shopOwner, 'get', promoters).expect(200);
    const [promoter] = itemPromoterListSchema.parse(list);
    expect(list).toHaveLength(1);
    expect(promoter).toMatchObject({
      person: { name: 'Linh T.' },
      post: { id: postId, isVideo: false },
      postCount: 1,
      clicks: 1,
      orders: 1,
      paid: 199_200,
    });
    expect(JSON.stringify(list)).not.toContain(creator.id);
    for (const who of [creator, buyer, stranger]) await call(who, 'get', promoters).expect(404);
    await call(shopOwner, 'get', '/orders/affiliate/promoters?kind=PRODUCT&id=x').expect(400);

    // Chủ shop nhắn được người giới thiệu qua bài đó dù chưa kết bạn; người ngoài không mượn đường này được.
    const openThread = (who: Actor) => call(who, 'post', '/social/threads').send({ postId });
    const thread = directThreadSchema.parse((await openThread(shopOwner).expect(200)).body);
    expect(thread).toMatchObject({ canSend: true, shop: { name: 'Nhà Sạch', isMine: true } });
    const message = { clientMessageId: randomUUID(), body: 'Cảm ơn bạn đã giới thiệu nhé' };
    await call(shopOwner, 'post', `/social/threads/${thread.id}/messages`)
      .send(message)
      .expect(200);
    const [inbox] = (await call(creator, 'get', '/social/threads').expect(200)).body;
    expect(inbox).toMatchObject({ id: thread.id, unread: 1, shop: { isMine: false } });
    for (const who of [creator, buyer, stranger]) await openThread(who).expect(404);

    // Bấm lại từ bài rồi mua lần nữa nhưng hàng lỗi: hoàn đủ, hoa hồng hủy, shop chịu phí giao hai chiều.
    await call(buyer, 'post', '/social/clicks').send({ item: robot.ref, source }).expect(204);
    const second = await buy(robot);
    const returned = second.groups[0].id;
    // Đơn đã trả tiền tính là đơn ngay, nhưng hoa hồng chỉ tính là đã trả khi đơn hoàn tất.
    const [waiting] = itemPromoterListSchema.parse(
      (await call(shopOwner, 'get', promoters).expect(200)).body,
    );
    expect(waiting).toMatchObject({ orders: 2, paid: 199_200 });
    await deliver(returned);
    const photoKeys = [await upload(buyer, '/orders/photos')];
    await call(buyer, 'post', `/orders/purchases/${returned}/returns`)
      .send({ reason: 'DEFECT', note: 'Không lên nguồn', photoKeys })
      .expect(201);
    await call(buyer, 'post', `/orders/purchases/${returned}/confirm`).expect(409);
    await call(shopOwner, 'post', `/orders/sales/${returned}/returns`)
      .send({ action: 'ACCEPT', note: 'Gửi lại giúp shop' })
      .expect(201);
    await call(admin, 'post', `/admin/orders/${returned}/advance`).send({}).expect(201);
    await call(shopOwner, 'post', `/orders/sales/${returned}/returns`)
      .send({ action: 'RECEIVED', note: 'Đã nhận lại' })
      .expect(201);
    const refund = await db.orderRefund.findUniqueOrThrow({ where: { sellerOrderId: returned } });
    expect(refund).toMatchObject({ amount: 2_540_000, status: 'PENDING' });
    expect((await walletOf(creator)).commission).toEqual({ available: 199_200, pending: 0 });
    expect((await walletOf(shopOwner)).sales.available).toBe(2_216_100 - 100_000);
    const notices = await db.outboxEvent.findMany({
      where: { type: 'order.notification', aggregateId: returned },
    });
    expect(notices.map(({ payload }) => payload)).toContainEqual({
      userId: shopOwner.id,
      template: 'order.return_charged',
      data: { sellerOrderId: returned, title: expect.any(String), amount: 100_000 },
    });
  });

  it('shop hạ hoa hồng thì bài cũ giữ mức cũ 30 ngày; một lượt bấm tính cho một đơn', async () => {
    const reviewer = await actor('Vũ An Nhiên');
    await addFollowers(db, reviewer.id);
    const robot = await sellRobot(10);
    const productId = robot.ref.id;
    const share = async () =>
      (
        await call(reviewer, 'post', '/community/posts')
          .send({ body: 'Dùng một tháng vẫn chạy êm.', item: robot.ref })
          .expect(201)
      ).body.id as string;
    const click = (postId: string) =>
      call(buyer, 'post', '/social/clicks')
        .send({ item: robot.ref, source: { type: 'POST', postId } })
        .expect(204);
    const isAd = async (postId: string) =>
      (await call(buyer, 'get', `/community/posts/${postId}`).expect(200)).body.affiliate;
    const rewardOf = ({ groups: [group] }: PurchaseOrder) =>
      db.commission.findFirst({ where: { orderItem: { sellerOrderId: group.id } } });

    const older = await share();
    await call(shopOwner, 'patch', `/shops/my/products/${productId}`)
      .send({ commissionPercent: 0 })
      .expect(200);
    const newer = await share();
    expect([await isAd(older), await isAd(newer)]).toEqual([true, false]);
    const kept = affiliateDashboardSchema.parse(
      (await call(reviewer, 'get', '/orders/affiliate').expect(200)).body,
    );
    expect(kept.items).toEqual([]);

    // Bài đăng sau khi shop tắt hoa hồng: khách vẫn mua được, không ai nhận gì.
    await click(newer);
    expect(await rewardOf(await buy(robot))).toBeNull();

    // Bài đăng trước: vẫn 8% dù shop đã hạ về 0.
    await click(older);
    const first = await buy(robot);
    expect(await rewardOf(first)).toMatchObject({ ratePercent: 8, amount: 199_200 });
    const sale = await call(shopOwner, 'get', `/orders/sales/${first.groups[0].id}`).expect(200);
    expect(sale.body.sellerNet).toBe(2_216_100);
    const dashboard = affiliateDashboardSchema.parse(
      (await call(reviewer, 'get', '/orders/affiliate').expect(200)).body,
    );
    expect(dashboard.items[0]).toMatchObject({ clicks: 1, orders: 1, kept: { percent: 8 } });

    // Mua lại mà không bấm lại thì không có hoa hồng, tiền hàng về đủ cho shop.
    const repeat = await buy(robot);
    expect(await rewardOf(repeat)).toBeNull();
    const plain = await call(shopOwner, 'get', `/orders/sales/${repeat.groups[0].id}`).expect(200);
    expect(plain.body.sellerNet).toBe(2_415_300);

    // Bấm lại thì tính tiếp. Đơn đó bị hủy thì lượt bấm chưa coi là đã dùng.
    await click(older);
    const cancelled = await buy(robot);
    expect(await rewardOf(cancelled)).toMatchObject({ ratePercent: 8, status: 'PENDING' });
    await call(buyer, 'post', `/orders/purchases/${cancelled.groups[0].id}/cancel`).expect(201);
    expect(await rewardOf(await buy(robot))).toMatchObject({ ratePercent: 8, status: 'PENDING' });

    // Quá 30 ngày kể từ lúc hạ: bài cũ cũng theo mức mới, hết là quảng cáo và lượt bấm không được ghi.
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
    await db.communityPost.update({ where: { id: older }, data: { createdAt: daysAgo(40) } });
    await db.shopCommissionCut.updateMany({ where: { productId }, data: { cutAt: daysAgo(31) } });
    expect(await isAd(older)).toBe(false);
    const clicks = () => db.referralClick.count({ where: { referrerId: reviewer.id } });
    const counted = await clicks();
    await click(older);
    expect(await clicks()).toBe(counted);

    await call(shopOwner, 'patch', `/shops/my/products/${productId}/status`)
      .send({ status: 'HIDDEN' })
      .expect(200);
  });

  it('trưng bày, trang cá nhân, đồ cũ tự khai và món cùng mẫu', async () => {
    const market = marketPageSchema.parse(
      (await call(creator, 'get', '/market/items?condition=NEW&affiliateOnly=true').expect(200))
        .body,
    );
    const robot = market.items.find((item) => item.title === 'Robot hút bụi Lumi R2')!;
    await call(creator, 'post', '/social/showcase').send({ item: robot.ref }).expect(201);
    // Chưa đủ người theo dõi thì không giới thiệu được, đủ rồi thì món của mình vẫn không đưa vào được.
    await call(shopOwner, 'post', '/social/showcase').send({ item: robot.ref }).expect(403);
    await addFollowers(db, shopOwner.id);
    await call(shopOwner, 'post', '/social/showcase').send({ item: robot.ref }).expect(409);

    const photoKeys = [
      await upload(creator, '/resale/photos'),
      await upload(creator, '/resale/photos'),
      await upload(creator, '/resale/photos'),
    ];
    const listing = await call(creator, 'post', '/resale/my/listings')
      .send({
        category: 'SMALL_ELECTRIC',
        title: 'Robot hút bụi dùng một năm',
        condition: 'GOOD',
        brand: 'Lumi',
        model: 'R-2',
        photoKeys,
      })
      .expect(201);
    await call(creator, 'post', `/resale/my/listings/${listing.body.id}/publish`)
      .send({ askingPrice: 1_100_000, addressId: await address(creator.id, 'Quận 1') })
      .expect(200);

    const me = socialProfileSchema.parse((await call(creator, 'get', '/social/me')).body);
    const seen = socialProfileSchema.parse(
      (await call(buyer, 'get', `/social/profiles/${me.publicId}`).expect(200)).body,
    );
    expect(JSON.stringify(seen)).not.toContain(creator.id);
    const showcase = showcasePageSchema.parse(
      (await call(buyer, 'get', `/social/profiles/${me.publicId}/showcase`).expect(200)).body,
    );
    expect(showcase.items.map((entry) => entry.item.ref.id)).toEqual([robot.ref.id]);
    const selling = marketPageSchema.parse(
      (await call(buyer, 'get', `/market/items?seller=${me.publicId}`).expect(200)).body,
    );
    expect(selling.items).toHaveLength(1);
    expect(selling.items[0]).toMatchObject({
      badge: 'SELF_DECLARED',
      seller: { name: 'Linh T.', publicId: me.publicId },
    });

    // Cùng hãng và model dù viết khác: đồ mới dẫn sang đồ cũ và ngược lại.
    const used = marketAlternativesSchema.parse(
      (await call(buyer, 'get', `/market/alternatives/PRODUCT/${robot.ref.id}`)).body,
    );
    expect(used.buyUsed?.ref.id).toBe(listing.body.id);
    const fresh = marketAlternativesSchema.parse(
      (await call(buyer, 'get', `/market/alternatives/LISTING/${listing.body.id}`)).body,
    );
    expect(fresh.buyNew?.ref.id).toBe(robot.ref.id);

    // Treo shop: món biến mất khỏi bài và Trưng bày, không lộ tên hay giá.
    const shopId = robot.seller!.shopId!;
    await call(admin, 'post', `/admin/shops/${shopId}/suspend`)
      .send({ suspended: true, reason: 'Nghi hàng giả' })
      .expect(204);
    const hidden = showcasePageSchema.parse(
      (await call(buyer, 'get', `/social/profiles/${me.publicId}/showcase`)).body,
    );
    expect(hidden.items[0].item).toMatchObject({
      availability: 'UNAVAILABLE',
      title: null,
      price: null,
      photoPath: null,
      seller: null,
    });
  });

  it('đồ cũ: hủy trước khi giao thì tin về chợ, bán xong thì thẻ hiện Đã bán', async () => {
    const seller = await actor('Lê Gia Hân');
    const photoKeys = [1, 2, 3].map(() => upload(seller, '/resale/photos'));
    const draft = {
      category: 'SMALL_ELECTRIC',
      title: 'Nồi chiên không dầu 5 lít',
      condition: 'GOOD',
      photoKeys: await Promise.all(photoKeys),
    };
    const { body: item } = await call(seller, 'post', '/resale/my/listings')
      .send(draft)
      .expect(201);
    await call(seller, 'post', `/resale/my/listings/${item.id}/publish`)
      .send({ askingPrice: 700_000, addressId: await address(seller.id, 'Quận 1') })
      .expect(200);
    // Chi tiết tin và chat không lộ họ tên thật.
    const page = await call(buyer, 'get', `/resale/listings/${item.id}`).expect(200);
    expect(page.body.seller.name).toBe('Hân L.');

    const line: CartLine = {
      ref: { kind: 'LISTING', id: item.id },
      variantId: null,
      qty: 1,
      seenPrice: 700_000,
    };
    const card = async () => (await call(buyer, 'get', `/market/items/LISTING/${item.id}`)).body;
    const cancelled = await buy(line);
    expect(await card()).toMatchObject({ availability: 'SOLD', title: draft.title });
    await call(buyer, 'post', `/orders/purchases/${cancelled.groups[0].id}/cancel`).expect(201);
    expect(await card()).toMatchObject({ availability: 'AVAILABLE', price: 700_000 });

    const kept = await buy(line);
    const [sold] = kept.groups[0].items;
    expect(await card()).toMatchObject({ availability: 'SOLD', title: draft.title });
    // Ảnh trong đơn đọc theo quyền của đơn, dù tin đã ẩn khỏi chợ.
    await call(buyer, 'get', sold.photoPath!).expect(200);
    await call(seller, 'get', sold.photoPath!).expect(200);
    await call(stranger, 'get', sold.photoPath!).expect(404);
  });

  it('người bán còn nợ phí trả hàng thì chưa đăng thêm được, trả hết thì đăng lại', async () => {
    const seller = await actor('Võ Anh Tuấn');
    const payment = await db.orderPayment.findFirstOrThrow({ select: { id: true } });
    const debt = await db.orderLedgerEntry.create({
      data: {
        paymentId: payment.id,
        ownerId: seller.id,
        sourceKey: randomUUID(),
        amount: 100_000,
        debit: 'SELLER',
        credit: 'CARRIER',
      },
    });
    const photoKeys = await Promise.all([1, 2, 3].map(() => upload(seller, '/resale/photos')));
    const { body: item } = await call(seller, 'post', '/resale/my/listings')
      .send({ category: 'DECOR', title: 'Đèn bàn gỗ sồi', condition: 'GOOD', photoKeys })
      .expect(201);
    const addressOf = await address(seller.id, 'Quận 1');
    const publish = () =>
      call(seller, 'post', `/resale/my/listings/${item.id}/publish`).send({
        askingPrice: 200_000,
        addressId: addressOf,
      });
    expect((await publish().expect(409)).body.code).toBe('SELLER_IN_DEBT');
    await db.orderLedgerEntry.delete({ where: { id: debt.id } });
    await publish().expect(200);
  });
});
