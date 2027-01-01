/** E2E bảng tin theo giỏ hàng, độ xem hết video, lọc loại hàng và "Xem món khác" (community.md mục 6, market.md mục 8). */
import {
  communityPostPageSchema,
  communityPostSchema,
  marketRelatedSchema,
  type CommunityPostsQuery,
  type HomeCategory,
  type ItemRef,
} from '@homecare/shared';
import request from 'supertest';
import { createActor, memoryStorage, startApi, type Actor } from './resale-fixtures';

const posts = '/community/posts';

describe('Community feed (e2e)', () => {
  let api: Awaited<ReturnType<typeof startApi>>;
  const users: string[] = [];

  beforeAll(async () => {
    api = await startApi(memoryStorage(new Map()));
  });
  afterAll(async () => {
    if (!api) return;
    const { prisma } = api;
    // Bài để lại sẽ chen vào bảng tin của suite khác.
    const inUsers = { in: users };
    const rows = await prisma.communityPost.findMany({
      where: { authorId: inUsers },
      select: { id: true },
    });
    const inPosts = { in: rows.map(({ id }) => id) };
    await prisma.communityView.deleteMany({ where: { postId: inPosts } });
    await prisma.communityPost.deleteMany({ where: { id: inPosts } });
    await prisma.communityVideo.deleteMany({ where: { ownerId: inUsers } });
    await prisma.marketSignal.deleteMany({ where: { userId: inUsers } });
    await prisma.cart.deleteMany({ where: { buyerId: inUsers } });
    await api.app.close();
  });

  const call = (who: Actor, method: 'get' | 'post' | 'put', path: string) =>
    request(api.http)
      [method]('/api/v1' + path)
      .set('Authorization', `Bearer ${who.token}`);

  async function actor() {
    const user = await createActor(api.app, 'CUSTOMER');
    users.push(user.id);
    return user;
  }

  async function shopOf(owner: Actor) {
    const shop = await api.prisma.shop.create({
      data: {
        ownerId: owner.id,
        name: 'Gian hàng bảng tin',
        description: 'Giới thiệu gian hàng',
        pickup: { line: '12 Lê Lợi', district: 'Quận 1', city: 'TP.HCM' },
        district: 'Quận 1',
      },
    });
    return async (
      title: string,
      category: HomeCategory,
      status: 'ACTIVE' | 'HIDDEN' = 'ACTIVE',
    ) => {
      const product = await api.prisma.shopProduct.create({
        data: {
          shopId: shop.id,
          title,
          description: 'Mô tả sản phẩm để kiểm thử',
          brand: 'Hãng',
          category,
          priceMin: 200_000,
          priceMax: 200_000,
          status,
          publishedAt: new Date(),
          photoKeys: [],
          variants: { create: { label: 'Chuẩn', price: 200_000, available: 5 } },
        },
        include: { variants: true },
      });
      const ref: ItemRef = { kind: 'PRODUCT', id: product.id };
      return { ref, variantId: product.variants[0].id };
    };
  }

  async function write(body: string, item?: ItemRef) {
    const who = await actor();
    const response = await call(who, 'post', posts)
      .send({ topic: 'DAILY', body, item })
      .expect(201);
    return communityPostSchema.parse(response.body);
  }

  const feed = async (who: Actor, query: Partial<CommunityPostsQuery>) =>
    communityPostPageSchema.parse(
      (
        await call(who, 'get', posts)
          .query({ limit: 50, ...query })
          .expect(200)
      ).body,
    ).items;

  it('thêm giỏ thì bài gắn đúng món đó lên đầu với lý do CART_ITEM, người khác không bị ảnh hưởng', async () => {
    const [seller, buyer, other] = [await actor(), await actor(), await actor()];
    const add = await shopOf(seller);
    const pot = await add('Nồi inox đáy dày', 'KITCHEN');
    const pan = await add('Chảo chống dính', 'KITCHEN');
    const panPost = await write('Chảo này chiên trứng không dính chút nào', pan.ref);
    const potPost = await write('Nồi này hầm canh giữ nhiệt lâu lắm', pot.ref);
    const plain = await write('Mẹo rửa nồi chảo cháy mà không trầy');
    expect(potPost.category).toBe('KITCHEN');
    const known = [panPost, potPost, plain].map(({ id }) => id);
    const mine = async (who: Actor) =>
      (await feed(who, { feed: 'FOR_YOU' })).filter(({ id }) => known.includes(id));

    await call(buyer, 'put', '/orders/cart')
      .send({ ref: pot.ref, variantId: pot.variantId, qty: 1, seenPrice: 200_000 })
      .expect(200);
    const seen = await mine(buyer);
    expect(seen.slice(0, 2)).toContainEqual(
      expect.objectContaining({
        id: potPost.id,
        reason: { code: 'CART_ITEM', category: 'KITCHEN' },
      }),
    );
    expect(seen.find(({ id }) => id === panPost.id)?.reason?.code).toBe('CART_SIMILAR');
    expect((await mine(other)).every(({ reason }) => !reason?.code.startsWith('CART'))).toBe(true);
  });

  it('báo số giây đã xem: giữ mức lớn nhất, chỉ một lượt xem, mỗi mốc ghi một lần', async () => {
    const [owner, viewer] = [await actor(), await actor()];
    const video = await api.prisma.communityVideo.create({
      data: { ownerId: owner.id, status: 'READY', playKey: 'x.mp4', durationSeconds: 30 },
    });
    const { id } = await api.prisma.communityPost.create({
      data: {
        authorId: owner.id,
        authorRole: 'CUSTOMER',
        topic: 'TIP',
        body: 'Mẹo rửa nồi chảo trong bếp',
        videoId: video.id,
      },
    });
    const view = (body?: object) => call(viewer, 'post', `${posts}/${id}/views`).send(body);
    const signals = async () =>
      (await api.prisma.marketSignal.findMany({ where: { userId: viewer.id, itemId: id } }))
        .map(({ type, count }) => `${type}:${count}`)
        .sort();

    await view({ watchedSeconds: 3 }).expect(200, { viewCount: 1 });
    // Lướt qua dưới 20% thì chưa tính là quan tâm.
    expect(await signals()).toEqual([]);
    await view({ watchedSeconds: 27 }).expect(200, { viewCount: 1 });
    await view({ watchedSeconds: 9 }).expect(200, { viewCount: 1 });
    expect(await signals()).toEqual(['FINISH:1', 'VIEW:1']);
    const rows = await api.prisma.communityView.findMany({ where: { postId: id } });
    expect(rows.map(({ watchedPercent }) => watchedPercent)).toEqual([90]);

    await view({ watchedSeconds: -1 }).expect(400);
    await view({ watchedSeconds: 601 }).expect(400);
    await view({ watchedSeconds: 1, percent: 100 }).expect(400);
    await view().expect(200, { viewCount: 1 });
  });

  it('xem món khác bỏ món của mình, món ẩn và chính nó; lọc loại hàng đúng ở mọi bảng tin', async () => {
    const [seller, viewer] = [await actor(), await actor()];
    const add = await shopOf(seller);
    const addOwn = await shopOf(viewer);
    const base = await add('Hũ gia vị thủy tinh', 'KITCHEN');
    const near = await add('Hũ gia vị nhựa', 'KITCHEN');
    const hidden = await add('Hũ gia vị ẩn', 'KITCHEN', 'HIDDEN');
    const own = await addOwn('Hũ gia vị của tôi', 'KITCHEN');
    const decor = await add('Đèn ngủ', 'DECOR');
    const path = `/market/items/PRODUCT/${base.ref.id}/related`;

    await request(api.http)
      .get('/api/v1' + path)
      .expect(401);
    const { items } = marketRelatedSchema.parse((await call(viewer, 'get', path).expect(200)).body);
    const ids = items.map(({ ref }) => ref.id);
    expect(ids[0]).toBe(near.ref.id);
    for (const { ref } of [base, hidden, own, decor]) expect(ids).not.toContain(ref.id);
    expect(items.every(({ category }) => category === 'KITCHEN')).toBe(true);

    const kitchen = await write('Hôm nay sắp lại kệ gia vị', near.ref);
    const lamp = await write('Đổi đèn mà phòng ngủ ấm hẳn', decor.ref);
    await call(viewer, 'put', `/social/follows/${kitchen.author.publicId}`).expect(200);
    await call(viewer, 'put', `/social/follows/${lamp.author.publicId}`).expect(200);
    for (const mode of ['ALL', 'FOLLOWING', 'FOR_YOU'] as const) {
      const found = await feed(viewer, { feed: mode, category: 'KITCHEN' });
      expect(found.map(({ id }) => id)).toContain(kitchen.id);
      expect(found.map(({ id }) => id)).not.toContain(lamp.id);
      expect(found.every(({ category }) => category === 'KITCHEN')).toBe(true);
    }
    await call(viewer, 'get', `${posts}?category=SAI`).expect(400);
  });
});
