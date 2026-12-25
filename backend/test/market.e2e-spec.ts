/** Layer e2e: gộp hai nguồn, ghép model, che thẻ và phân xử mua tin đồng thời. */
import { randomUUID } from 'node:crypto';
import {
  MARKET_SORTS,
  marketItemCardSchema,
  type MarketItemCard,
  type MarketPage,
} from '@homecare/shared';
import request from 'supertest';
import { MarketItemService } from '../src/modules/market';
import { ResaleSaleService } from '../src/modules/resale';
import { createActor, memoryStorage, startApi, type Actor } from './resale-fixtures';

describe('Market (e2e)', () => {
  let api: Awaited<ReturnType<typeof startApi>>;
  const objects = new Map<string, Buffer>();
  beforeAll(async () => {
    api = await startApi(memoryStorage(objects));
  });
  afterAll(async () => {
    await api?.app.close();
  });

  const call = (who: Actor, method: 'get' | 'post', path: string) =>
    request(api.http)
      [method]('/api/v1' + path)
      .set('Authorization', `Bearer ${who.token}`);

  it('phân trang bốn kiểu, tìm cùng model và che toàn bộ dữ liệu khi shop bị treo', async () => {
    const { prisma, app } = api;
    const [owner, seller, buyer, other, admin] = await Promise.all([
      createActor(app, 'CUSTOMER'),
      createActor(app, 'CUSTOMER'),
      createActor(app, 'CUSTOMER'),
      createActor(app, 'CUSTOMER'),
      createActor(app, 'ADMIN'),
    ]);
    const shop = await prisma.shop.create({
      data: {
        ownerId: owner.id,
        name: 'Gian hàng kiểm thử',
        description: 'Giới thiệu gian hàng',
        pickup: { line: '12 Lê Lợi', district: 'Quận 1', city: 'TP.HCM' },
        district: 'Quận 1',
      },
    });
    const photoKeys = Array.from({ length: 3 }, () => {
      const key = `resale/listings/${seller.id}/${randomUUID()}.jpg`;
      objects.set(key, Buffer.from('ảnh kiểm thử'));
      return key;
    });
    const listingInput = {
      title: 'Bếp gia đình M3',
      category: 'KITCHEN',
      condition: 'GOOD',
      brand: 'Hãng Đỏ',
      model: 'M-3',
    };
    await call(seller, 'post', '/resale/my/listings')
      .send({ ...listingInput, photoKeys: photoKeys.slice(0, 2) })
      .expect(400);
    const { body: draft } = await call(seller, 'post', '/resale/my/listings')
      .send({ ...listingInput, photoKeys })
      .expect(201);
    await call(other, 'post', `/resale/my/listings/${draft.id}/publish`)
      .send({ askingPrice: 150_000 })
      .expect(404);
    const { body: listing } = await call(seller, 'post', `/resale/my/listings/${draft.id}/publish`)
      .send({ askingPrice: 150_000 })
      .expect(200);
    const product = await prisma.shopProduct.create({
      data: {
        shopId: shop.id,
        title: 'Bếp mới M3',
        description: 'Mô tả sản phẩm để kiểm thử',
        brand: 'Hang Do',
        model: 'M3',
        modelKey: 'hangdo:m3',
        category: 'KITCHEN',
        priceMin: 150_000,
        priceMax: 150_000,
        status: 'ACTIVE',
        publishedAt: new Date(listing.publishedAt),
        commissionPercent: 1,
        photoKeys: [],
        variants: { create: { label: 'Chuẩn', price: 150_000, available: 1 } },
      },
    });

    for (const sort of MARKET_SORTS) {
      const query = { sort, limit: 1, category: 'KITCHEN', q: 'M3' };
      const first = (await call(buyer, 'get', '/market/items').query(query).expect(200))
        .body as MarketPage;
      expect(first.items.map((item) => item.ref.id)).toEqual([listing.id]);
      expect(first.nextCursor).toBeTruthy();
      const second = (
        await call(buyer, 'get', '/market/items')
          .query({ ...query, cursor: first.nextCursor })
          .expect(200)
      ).body as MarketPage;
      expect(second.items.map((item) => item.ref.id)).toEqual([product.id]);
      expect(second.nextCursor).toBeNull();
    }

    const { body: alternatives } = await call(
      buyer,
      'get',
      `/market/alternatives/PRODUCT/${product.id}`,
    ).expect(200);
    expect(alternatives.buyUsed).toMatchObject({ ref: { id: listing.id }, badge: 'SELF_DECLARED' });
    const { body: buyNew } = await call(
      buyer,
      'get',
      `/market/alternatives/LISTING/${listing.id}`,
    ).expect(200);
    expect(buyNew.buyNew.ref.id).toBe(product.id);
    await call(admin, 'post', `/admin/shops/${shop.id}/suspend`)
      .send({ suspended: true, reason: 'Treo vì kiểm tra' })
      .expect(204);
    const { body: hidden } = await call(buyer, 'get', `/market/items/PRODUCT/${product.id}`).expect(
      200,
    );
    expect(marketItemCardSchema.parse(hidden)).toEqual({
      ref: { kind: 'PRODUCT', id: product.id },
      availability: 'UNAVAILABLE',
      title: null,
      category: null,
      price: null,
      priceMax: null,
      photoPath: null,
      badge: null,
      seller: null,
      district: null,
      commissionPercent: null,
      soldCount: 0,
      isMine: false,
    } satisfies MarketItemCard);
    const refs = [
      { kind: 'LISTING', id: listing.id },
      hidden.ref,
      { kind: 'LISTING', id: listing.id },
    ];
    expect(
      (await app.get(MarketItemService).cards(refs, buyer.id)).map((card) => card.ref),
    ).toEqual(refs);

    const sale = app.get(ResaleSaleService);
    const thread = await prisma.resaleThread.create({
      data: { buyerId: buyer.id, sellerId: seller.id, listingId: listing.id },
    });
    await prisma.resaleOffer.create({
      data: {
        threadId: thread.id,
        listingId: listing.id,
        buyerId: buyer.id,
        amount: 120_000,
        listingPrice: 150_000,
        status: 'ACCEPTED',
      },
    });
    const reserve = (id: string) =>
      prisma.$transaction(async (tx) => {
        const [line] = await sale.lockForSale([listing.id], id, tx);
        await sale.hold(listing.id, new Date(Date.now() + 900_000), tx);
        return line;
      });
    await expect(reserve(seller.id)).rejects.toMatchObject({ code: 'ITEM_UNAVAILABLE' });
    await expect(
      prisma.$transaction((tx) => sale.lockForSale([listing.id], buyer.id, tx)),
    ).resolves.toMatchObject([{ unitPrice: 120_000 }]);
    await expect(
      prisma.$transaction((tx) => sale.lockForSale([listing.id], other.id, tx)),
    ).resolves.toMatchObject([{ unitPrice: 150_000 }]);
    const results = await Promise.allSettled([reserve(buyer.id), reserve(other.id)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { code: 'ITEM_UNAVAILABLE' },
    });
    await call(buyer, 'get', `/market/items/LISTING/${listing.id}`)
      .expect(200)
      .expect(({ body }) => expect(body.availability).toBe('HELD'));
    await prisma.$transaction((tx) => sale.markSold(listing.id, tx));
    await call(buyer, 'get', `/market/items/LISTING/${listing.id}`)
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ availability: 'SOLD', price: 150_000 }));

    await call(seller, 'post', `/resale/my/listings/${listing.id}/publish`)
      .send({ askingPrice: 150_000 })
      .expect(409);
    await prisma.$transaction((tx) => sale.reopenAfterReturn(listing.id, tx));
    expect(await prisma.resaleListing.findUnique({ where: { id: listing.id } })).toMatchObject({
      status: 'HIDDEN',
      soldAt: null,
    });
    await call(seller, 'post', `/resale/my/listings/${listing.id}/publish`)
      .send({ askingPrice: 150_000 })
      .expect(200);
    await prisma.resaleListing.update({
      where: { id: listing.id },
      data: { publishedAt: new Date(Date.now() - 60 * 86_400_000) },
    });
    await call(buyer, 'get', `/market/items/LISTING/${listing.id}`)
      .expect(200)
      .expect(({ body }) => expect(body.availability).toBe('UNAVAILABLE'));
  });
});
