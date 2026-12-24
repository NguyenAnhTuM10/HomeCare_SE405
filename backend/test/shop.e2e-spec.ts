/** Layer e2e: hồ sơ, quyền chủ shop, duyệt, ảnh và các cuộc đua tồn kho. */
import { EventEmitter2 } from '@nestjs/event-emitter';
import { type TestingModule } from '@nestjs/testing';
import sharp from 'sharp';
import request from 'supertest';
import { createActor, memoryStorage, startApi, startWorker, type Actor } from './resale-fixtures';
import { ShopStockService } from '../src/modules/shop';

describe('Shop (e2e)', () => {
  let api: Awaited<ReturnType<typeof startApi>>;
  let worker: TestingModule;
  const objects = new Map<string, Buffer>();
  beforeAll(async () => {
    api = await startApi(memoryStorage(objects));
  });
  afterAll(async () => {
    try {
      await worker?.close();
    } finally {
      await api?.app.close();
    }
  });

  const call = (who: Actor, method: 'get' | 'post' | 'patch', path: string) =>
    request(api.http)
      [method]('/api/v1' + path)
      .set('Authorization', `Bearer ${who.token}`);

  it('duyệt một hồ sơ, giữ quyền CUSTOMER, bảo vệ ảnh và chỉ trừ tồn một lần', async () => {
    const { app, prisma } = api;
    const [owner, buyer, buyer2, admin] = await Promise.all([
      createActor(app, 'CUSTOMER'),
      createActor(app, 'CUSTOMER'),
      createActor(app, 'CUSTOMER'),
      createActor(app, 'ADMIN'),
    ]);
    await call(owner, 'get', '/shops/my').expect(200, { application: null, shop: null });
    const address = (userId: string) =>
      prisma.address.create({
        data: {
          userId,
          label: 'Nhà',
          line1: '32 Lê Lợi',
          district: 'Quận 1',
          city: 'TP.HCM',
          lat: 10.77,
          lng: 106.7,
        },
      });
    const [otherAddress, ownAddress] = await Promise.all([address(buyer.id), address(owner.id)]);
    const input = {
      name: 'Cửa hàng mới',
      description: 'Gian hàng cho gia đình',
      categories: ['WASHER'],
      addressId: otherAddress.id,
    };
    await call(owner, 'post', '/shops/applications').send(input).expect(404);
    const submissions = await Promise.all(
      [1, 2].map(() =>
        call(owner, 'post', '/shops/applications').send({ ...input, addressId: ownAddress.id }),
      ),
    );
    expect(submissions.map((response) => response.status).sort()).toEqual([201, 409]);
    const application = submissions.find((response) => response.status === 201)!.body;
    await call(buyer, 'post', `/admin/shops/applications/${application.id}/decision`)
      .send({ approve: true })
      .expect(403);
    await call(admin, 'post', `/admin/shops/applications/${application.id}/decision`)
      .send({ approve: true })
      .expect(200);
    const mine = (await call(owner, 'get', '/shops/my').expect(200)).body;
    expect(mine.application.status).toBe('APPROVED');
    expect(
      await prisma.user.findUnique({ where: { id: owner.id }, select: { role: true } }),
    ).toEqual({ role: 'CUSTOMER' });
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: { type: 'shop.application_decided', aggregateId: application.id },
    });
    expect(event.payload).toMatchObject({
      ownerId: owner.id,
      shopId: mine.shop.id,
      status: 'APPROVED',
    });

    worker = await startWorker();
    const emitter = worker.get(EventEmitter2);
    await emitter.emitAsync(event.type, event.payload, { eventId: event.id });
    await emitter.emitAsync(event.type, event.payload, { eventId: event.id });
    expect(await prisma.notification.count({ where: { userId: owner.id, type: event.type } })).toBe(
      1,
    );

    const jpg = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'white' } })
      .jpeg()
      .toBuffer();
    const {
      body: { photoKey },
    } = await call(owner, 'post', '/shops/photos').attach('photo', jpg, 'shop.jpg').expect(201);
    const { body: product } = await call(owner, 'post', '/shops/my/products')
      .send({
        title: 'Máy giặt mới',
        category: 'WASHER',
        brand: 'LG',
        model: 'WM-1',
        description: 'Mô tả máy giặt mới',
        photoKeys: [photoKey],
        commissionPercent: 8,
        variants: [
          { label: 'Trắng', price: 2_000_000, stock: 1 },
          { label: 'Đen', price: 2_500_000, stock: 0 },
        ],
      })
      .expect(201);
    const path = `/shops/my/products/${product.id}`;
    const variant = product.variants[0];
    const variantPath = `${path}/variants/${variant.id}`;
    await call(buyer, 'post', variantPath + '/stock')
      .send({ delta: 1 })
      .expect(404);
    await call(buyer, 'get', product.photoPaths[0]).expect(404);
    await call(owner, 'patch', path + '/status')
      .send({ status: 'ACTIVE' })
      .expect(200);
    await call(buyer, 'get', product.photoPaths[0]).expect(200);
    await call(buyer, 'get', `/shops/${mine.shop.id}/products`).expect(200);
    await call(buyer, 'get', `/shop-products/${product.id}`).expect(200);

    const stock = app.get(ShopStockService);
    const order = (buyerId: string, qty: number, version: number) =>
      prisma.$transaction((tx) =>
        stock.reserve([{ variantId: variant.id, qty, version }], buyerId, tx),
      );
    await expect(order(owner.id, 1, variant.version)).rejects.toMatchObject({
      code: 'ITEM_UNAVAILABLE',
    });
    for (const [available, qty] of [
      [1, 1],
      [3, 2],
    ]) {
      if (available === 3)
        await call(owner, 'post', variantPath + '/stock')
          .send({ delta: 3 })
          .expect(200);
      const results = await Promise.allSettled([
        order(buyer.id, qty, variant.version),
        order(buyer2.id, qty, variant.version),
      ]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(results.find((result) => result.status === 'rejected')).toMatchObject({
        reason: { code: 'ITEM_UNAVAILABLE' },
      });
      expect(await prisma.shopVariant.findUnique({ where: { id: variant.id } })).toMatchObject({
        available: available - qty,
      });
    }
    await call(owner, 'patch', variantPath)
      .send({ version: variant.version, price: 2_200_000 })
      .expect(200);
    await expect(order(buyer.id, 1, variant.version)).rejects.toMatchObject({
      code: 'ITEM_UNAVAILABLE',
    });
    await expect(
      prisma.$transaction((tx) =>
        stock.reserve(
          [
            { variantId: variant.id, qty: 1, version: variant.version + 1 },
            { variantId: product.variants[1].id, qty: 1, version: 1 },
          ],
          buyer.id,
          tx,
        ),
      ),
    ).rejects.toMatchObject({ code: 'ITEM_UNAVAILABLE' });
    expect(await prisma.shopVariant.findUnique({ where: { id: variant.id } })).toMatchObject({
      available: 1,
    });

    await call(admin, 'post', `/admin/shops/${mine.shop.id}/suspend`)
      .send({ suspended: true, reason: 'Kiểm tra gian hàng' })
      .expect(204);
    await call(buyer, 'get', product.photoPaths[0]).expect(404);
    await call(buyer, 'get', `/shop-products/${product.id}`).expect(404);
  });
});
