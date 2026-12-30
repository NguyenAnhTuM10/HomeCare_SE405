/** E2E "Dành cho bạn" (docs/specs/market.md mục 8): API, database và Redis thật; hai người thấy hai thứ tự khác nhau. */
import { randomUUID } from 'node:crypto';
import { forYouPageSchema, itemRefKey, type HomeCategory } from '@homecare/shared';
import request from 'supertest';
import { MarketInterestService } from '../src/modules/market';
import { createActor, memoryStorage, startApi, type Actor } from './resale-fixtures';

describe('Market for you (e2e)', () => {
  let api: Awaited<ReturnType<typeof startApi>>;
  beforeAll(async () => {
    api = await startApi(memoryStorage(new Map()));
  });
  afterAll(async () => {
    await api?.app.close();
  });

  const call = (who: Actor, method: 'get' | 'post' | 'put' | 'delete', path: string) =>
    request(api.http)
      [method]('/api/v1' + path)
      .set('Authorization', `Bearer ${who.token}`);

  it('xếp theo hành vi từng người, nối trang ổn định, bỏ hàng của mình và hàng vừa bị ẩn', async () => {
    const { prisma, app } = api;
    const [owner, cook, decorator] = await Promise.all(
      [1, 2, 3].map(() => createActor(app, 'CUSTOMER')),
    );
    const shop = await prisma.shop.create({
      data: {
        ownerId: owner.id,
        name: 'Gian hàng gợi ý',
        description: 'Giới thiệu gian hàng',
        pickup: { line: '12 Lê Lợi', district: 'Quận 1', city: 'TP.HCM' },
        district: 'Quận 1',
      },
    });
    const add = (category: HomeCategory) =>
      prisma.shopProduct.create({
        data: {
          shopId: shop.id,
          title: category === 'KITCHEN' ? 'Nồi kiểm thử' : 'Đèn kiểm thử',
          description: 'Mô tả sản phẩm để kiểm thử',
          brand: 'Hãng',
          category,
          priceMin: 200_000,
          priceMax: 200_000,
          status: 'ACTIVE',
          publishedAt: new Date(),
          photoKeys: [],
          variants: { create: { label: 'Chuẩn', price: 200_000, available: 5 } },
        },
      });
    const kitchen = [await add('KITCHEN'), await add('KITCHEN'), await add('KITCHEN')];
    const decor = [await add('DECOR'), await add('DECOR'), await add('DECOR')];
    const mine = new Set([...kitchen, ...decor].map(({ id }) => id));

    await request(api.http).get('/api/v1/market/for-you').expect(401);
    const view = (who: Actor, id: string) =>
      call(who, 'post', `/market/items/PRODUCT/${id}/views`).expect(204);
    // Bấm nhiều lần cùng lúc vẫn một dòng; món không có thật thì bỏ qua.
    await Promise.all([1, 2, 3].map(() => view(cook, kitchen[0].id)));
    await view(cook, randomUUID());
    await view(owner, kitchen[0].id);
    await call(decorator, 'post', `/market/items/PRODUCT/${decor[0].id}/views`).expect(204);
    const signals = await prisma.marketSignal.findMany({
      where: { userId: { in: [cook.id, owner.id] } },
    });
    expect(signals).toMatchObject([
      { userId: cook.id, type: 'VIEW', category: 'KITCHEN', price: 200_000, count: 3 },
    ]);

    const page = async (who: Actor, query: object = {}) =>
      forYouPageSchema.parse(
        (await call(who, 'get', '/market/for-you').query(query).expect(200)).body,
      );
    const forCook = await page(cook);
    const forDecorator = await page(decorator);
    expect(forCook.items[0]).toMatchObject({ card: { category: 'KITCHEN' }, reason: 'SIMILAR' });
    expect(forDecorator.items[0]).toMatchObject({
      card: { category: 'DECOR' },
      reason: 'SIMILAR',
    });
    expect(
      (await page(owner, { limit: 40 })).items.filter(({ card }) => mine.has(card.ref.id)),
    ).toEqual([]);

    // Trang hai nối đúng chỗ dù sở thích vừa đổi, không lặp món nào.
    const first = await page(cook, { condition: 'NEW', limit: 2 });
    await view(cook, decor[1].id);
    const gone = [...mine].find((id) => !first.items.some(({ card }) => card.ref.id === id))!;
    await prisma.shopProduct.update({ where: { id: gone }, data: { status: 'HIDDEN' } });
    const rest = await page(cook, { condition: 'NEW', limit: 40, cursor: first.nextCursor! });
    const keys = [...first.items, ...rest.items].map(({ card }) => itemRefKey(card.ref));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).not.toContain(`PRODUCT:${gone}`);
    expect(keys.filter((key) => mine.has(key.split(':')[1]))).toHaveLength(5);
    await call(cook, 'get', '/market/for-you?cursor=sai').expect(400);

    // Tìm chữ và mở nhóm hàng cũng là tín hiệu; "Không quan tâm" thì món đó mất hẳn.
    await call(decorator, 'get', '/market/items?category=KITCHEN&condition=NEW').expect(200);
    await call(decorator, 'post', `/market/items/PRODUCT/${decor[2].id}/dismiss`).expect(204);
    const types = await prisma.marketSignal.findMany({
      where: { userId: decorator.id },
      select: { type: true },
    });
    expect(new Set(types.map(({ type }) => type))).toEqual(new Set(['SEARCH', 'VIEW', 'HIDE']));
    const left = await page(decorator, { limit: 40 });
    expect(left.items.map(({ card }) => card.ref.id)).not.toContain(decor[2].id);

    // Thêm nồi vào giỏ: chỉ nồi khác lên đầu, chảo cùng nhóm đồ bếp thì không; bỏ khỏi giỏ là thôi.
    const shopper = await createActor(app, 'CUSTOMER');
    const pan = await add('KITCHEN');
    await prisma.shopProduct.update({ where: { id: pan.id }, data: { title: 'Chảo kiểm thử' } });
    const { id: variantId } = await prisma.shopVariant.findFirstOrThrow({
      where: { productId: kitchen[1].id },
    });
    const line = {
      ref: { kind: 'PRODUCT', id: kitchen[1].id },
      variantId,
      qty: 1,
      seenPrice: 200_000,
    };
    const { body: cart } = await call(shopper, 'put', '/orders/cart').send(line).expect(200);
    const suggested = await page(shopper, { limit: 40 });
    const wanted = suggested.items.filter(({ reason }) => reason === 'SIMILAR');
    expect(wanted.length).toBeGreaterThan(0);
    expect(suggested.items.slice(0, wanted.length)).toEqual(wanted);
    expect(wanted.every(({ card }) => /^Nồi|^Bộ nồi/.test(card.title!))).toBe(true);
    expect(suggested.items.map(({ card }) => card.ref.id)).not.toContain(kitchen[1].id);
    await call(shopper, 'delete', `/orders/cart/${cart[0].id}`).expect((res) => {
      if (res.status >= 300) throw new Error(`Không bỏ được khỏi giỏ: ${res.status}`);
    });
    const after = await page(shopper, { limit: 40 });
    expect(after.items.every(({ reason }) => reason !== 'SIMILAR')).toBe(true);

    // Đã mua thì món đó không xuất hiện lại.
    await app
      .get(MarketInterestService)
      .record(cook.id, 'PURCHASE', [{ kind: 'PRODUCT', id: kitchen[0].id }]);
    const later = await page(cook, { limit: 40 });
    expect(later.items.map(({ card }) => card.ref.id)).not.toContain(kitchen[0].id);
  });
});
