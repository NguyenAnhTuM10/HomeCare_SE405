/** E2E hồ sơ, bạn bè, Trưng bày và giới thiệu qua API. */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { directMessageSchema, directThreadSchema, socialProfileSchema } from '@homecare/shared';
import { ReferralService } from '../src/modules/social';
import { addFollowers } from './creator-fixture';
import { startM4Api } from './m4-fixtures';
import { createActor, type Actor } from './resale-fixtures';

describe('Social (e2e)', () => {
  const catalog = new Map<string, { owner?: string; rate?: number }>();
  const users: string[] = [];
  let api: Awaited<ReturnType<typeof startM4Api>>;
  const path = '/api/v1/social';
  const posts = '/api/v1/community/posts';

  beforeAll(async () => {
    api = await startM4Api(new Map(), catalog);
  });
  afterEach(async () => {
    if (!api) return;
    const db = api.prisma;
    const ids = { in: users.splice(0) };
    await db.directMessage.deleteMany({ where: { senderId: ids } });
    await db.directThread.deleteMany({ where: { OR: [{ userA: ids }, { userB: ids }] } });
    await db.socialFollow.deleteMany({
      where: { OR: [{ followerId: ids }, { followingId: ids }] },
    });
    await db.referralClick.deleteMany({ where: { OR: [{ buyerId: ids }, { referrerId: ids }] } });
    await db.showcaseItem.deleteMany({ where: { ownerId: ids } });
    await db.communityPost.deleteMany({ where: { authorId: ids } });
    await db.auditLog.deleteMany({ where: { actorId: ids } });
    await db.socialProfile.deleteMany({ where: { userId: ids } });
    await db.user.deleteMany({ where: { id: ids } });
    catalog.clear();
  });
  afterAll(async () => {
    await api?.app.close();
  });

  const call = (user: Actor, method: 'get' | 'put' | 'post' | 'patch' | 'delete', url: string) =>
    request(api.http)[method](url).set('Authorization', `Bearer ${user.token}`);

  async function actor() {
    const user = await createActor(api.app, 'CUSTOMER');
    users.push(user.id);
    const { publicId } = socialProfileSchema.parse(
      (await call(user, 'get', path + '/me').expect(200)).body,
    );
    return { ...user, publicId };
  }

  it('mở chat giữa bạn bè, gửi đúng một tin, giữ lịch sử và chặn người lạ', async () => {
    const a = await actor();
    const b = await actor();
    const stranger = await actor();
    await call(a, 'patch', path + '/me')
      .send({ displayName: 'Người mê cây' })
      .expect(200);
    const follow = path + '/follows/';
    await call(a, 'put', follow + b.publicId).expect(200, {
      relation: 'FOLLOWING',
      followerCount: 1,
    });
    await call(a, 'put', follow + b.publicId).expect(200, {
      relation: 'FOLLOWING',
      followerCount: 1,
    });
    await call(b, 'put', follow + a.publicId).expect(200, {
      relation: 'FRIENDS',
      followerCount: 1,
    });
    const { id, person } = directThreadSchema.parse(
      (
        await call(b, 'post', path + '/threads')
          .send({ publicId: a.publicId })
          .expect(200)
      ).body,
    );
    expect(person.name).toBe('Người mê cây');
    const thread = path + '/threads/' + id;
    const dto = { clientMessageId: randomUUID(), body: 'Chào bạn' };
    const first = directMessageSchema.parse(
      (
        await call(a, 'post', thread + '/messages')
          .send(dto)
          .expect(200)
      ).body,
    );
    await call(a, 'post', thread + '/messages')
      .send(dto)
      .expect(200, first);
    await call(stranger, 'get', thread + '/messages').expect(404);
    await call(stranger, 'post', thread + '/read').expect(404);
    await call(b, 'post', thread + '/read').expect(204);
    const list = await call(a, 'get', thread + '/messages').expect(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].readAt).not.toBeNull();
    await call(a, 'delete', follow + b.publicId).expect(200, {
      relation: 'FOLLOWS_ME',
      followerCount: 0,
    });
    await call(a, 'delete', follow + b.publicId).expect(200, {
      relation: 'FOLLOWS_ME',
      followerCount: 0,
    });
    await call(a, 'post', thread + '/messages')
      .send({ ...dto, clientMessageId: randomUUID() })
      .expect(409);
    expect((await call(a, 'get', thread).expect(200)).body.canSend).toBe(false);
  });

  it('đúng 50 người theo dõi thì chưa có Trưng bày, thêm một người là mở', async () => {
    const a = await actor();
    const item = { kind: 'PRODUCT' as const, id: randomUUID() };
    catalog.set(item.id, {});
    const me = async () => (await call(a, 'get', path + '/me').expect(200)).body;
    users.push(...(await addFollowers(api.prisma, a.id, 50)));
    expect(await me()).toMatchObject({ followerCount: 50, isCreator: false });
    const refused = await call(a, 'post', path + '/showcase')
      .send({ item })
      .expect(403);
    expect(refused.body.code).toBe('CREATOR_REQUIRED');
    const fan = await actor();
    await call(fan, 'put', path + '/follows/' + a.publicId).expect(200);
    expect(await me()).toMatchObject({ followerCount: 51, isCreator: true });
    await call(a, 'post', path + '/showcase')
      .send({ item })
      .expect(201);
  });

  it('giữ hạn mức Trưng bày khi hai món được thêm đồng thời', async () => {
    const a = await actor();
    users.push(...(await addFollowers(api.prisma, a.id)));
    await api.prisma.showcaseItem.createMany({
      data: Array.from({ length: 99 }, () => ({ ownerId: a.id, productId: randomUUID() })),
    });
    const candidates = Array.from({ length: 3 }, () => ({ kind: 'PRODUCT', id: randomUUID() }));
    for (const item of candidates) catalog.set(item.id, {});
    const url = path + '/showcase';
    const results = await Promise.all(
      candidates.slice(0, 2).map((item) => call(a, 'post', url).send({ item })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const rejected = await call(a, 'post', url).send({ item: candidates[2] }).expect(409);
    expect(rejected.body.code).toBe('SHOWCASE_FULL');
    catalog.set(candidates[2].id, { owner: a.id });
    expect((await call(a, 'post', url).send({ item: candidates[2] }).expect(409)).body.code).toBe(
      'ITEM_UNAVAILABLE',
    );
    expect(await api.prisma.showcaseItem.count({ where: { ownerId: a.id } })).toBe(100);
  });

  it('xác minh món trong bài và chốt tỷ lệ khi bấm', async () => {
    const author = await actor();
    const buyer = await actor();
    const seller = await actor();
    const item = { kind: 'PRODUCT' as const, id: randomUUID() };
    const other = { kind: 'PRODUCT' as const, id: randomUUID() };
    catalog.set(item.id, { owner: seller.id, rate: 8 });
    catalog.set(other.id, { owner: seller.id, rate: 3 });
    const post = await call(author, 'post', posts)
      .send({ body: 'Bài giới thiệu món trong nhà', item })
      .expect(201);
    const source = { type: 'POST', postId: post.body.id };
    // Khách thường gắn món vẫn được, nhưng không phải liên kết có hoa hồng và lượt bấm không được ghi.
    expect(post.body).toMatchObject({ affiliate: false, item: { ref: item } });
    await call(buyer, 'post', path + '/clicks')
      .send({ item, source })
      .expect(204);
    expect(await api.prisma.referralClick.count({ where: { buyerId: buyer.id } })).toBe(0);
    users.push(...(await addFollowers(api.prisma, author.id)));
    const seen = await call(buyer, 'get', posts + '/' + post.body.id).expect(200);
    expect(seen.body.affiliate).toBe(true);

    await call(buyer, 'post', path + '/clicks')
      .send({ item: other, source })
      .expect(404);
    expect(await api.prisma.referralClick.count({ where: { buyerId: buyer.id } })).toBe(0);
    await call(buyer, 'post', path + '/clicks')
      .send({ item, source })
      .expect(204);
    catalog.set(item.id, { owner: seller.id, rate: 20 });
    const items = [{ ref: item, sellerId: seller.id }];
    const service = api.app.get(ReferralService);
    const now = new Date();
    const attributed = await api.prisma.$transaction((tx) =>
      service.attribute(buyer.id, items, now, tx),
    );
    expect(attributed).toMatchObject([{ ref: item, referrerId: author.id, ratePercent: 8 }]);
    const late = new Date(now.getTime() + 8 * 86_400_000);
    expect(
      await api.prisma.$transaction((tx) => service.attribute(buyer.id, items, late, tx)),
    ).toEqual([]);
  });
});
