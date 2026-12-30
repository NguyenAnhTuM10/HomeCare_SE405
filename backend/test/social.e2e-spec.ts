/** E2E hồ sơ, bạn bè, Trưng bày và giới thiệu qua API. */
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  directKeysSchema,
  directMessageSchema,
  directThreadSchema,
  socialProfileSchema,
  type DirectCipher,
} from '@homecare/shared';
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
    await db.directKey.deleteMany({ where: { userId: ids } });
    await db.directThread.deleteMany({ where: { OR: [{ userA: ids }, { userB: ids }] } });
    await db.socialFollow.deleteMany({
      where: { OR: [{ followerId: ids }, { followingId: ids }] },
    });
    await db.referralClick.deleteMany({ where: { OR: [{ buyerId: ids }, { referrerId: ids }] } });
    await db.showcaseItem.deleteMany({ where: { ownerId: ids } });
    await db.communityPost.deleteMany({ where: { authorId: ids } });
    await db.auditLog.deleteMany({ where: { actorId: ids } });
    await db.shop.deleteMany({ where: { ownerId: ids } });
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

  it('khách nhắn gian hàng không cần kết bạn, tách khỏi chat bạn bè, đóng shop thì chỉ đọc', async () => {
    const seller = await actor();
    const buyer = await actor();
    const stranger = await actor();
    const { id: shopId } = await api.prisma.shop.create({
      data: {
        ownerId: seller.id,
        name: 'Nhà Gọn',
        description: 'Đồ dọn nhà',
        pickup: { line: '12 Lê Lợi', district: 'Quận 1', city: 'TP.HCM' },
        district: 'Quận 1',
      },
    });
    const open = (user: Actor, body: object) => call(user, 'post', path + '/threads').send(body);
    const [first, second] = await Promise.all([
      open(buyer, { shopId }).expect(200),
      open(buyer, { shopId }).expect(200),
    ]);
    const thread = directThreadSchema.parse(first.body);
    expect(second.body.id).toBe(thread.id);
    expect(thread).toMatchObject({ canSend: true, shop: { name: 'Nhà Gọn', isMine: false } });
    expect(JSON.stringify(thread)).not.toContain(seller.id);
    await open(buyer, { publicId: seller.publicId }).expect(409);
    await open(buyer, { publicId: seller.publicId, shopId }).expect(400);
    await open(buyer, {}).expect(400);
    await open(buyer, { shopId: randomUUID() }).expect(404);
    await open(seller, { shopId }).expect(409);

    const url = path + '/threads/' + thread.id;
    const say = (user: Actor, body: string) =>
      call(user, 'post', url + '/messages').send({ clientMessageId: randomUUID(), body });
    await say(buyer, 'Cây lau này còn màu xám không shop?').expect(200);
    await say(seller, 'Còn bạn nhé').expect(200);
    await say(stranger, 'Chen ngang').expect(404);
    const [inbox] = (await call(seller, 'get', path + '/threads').expect(200)).body;
    expect(inbox).toMatchObject({ id: thread.id, unread: 1, shop: { isMine: true } });

    // Hai người kết bạn thì có thêm một cuộc riêng, tin mua bán không lẫn vào.
    await call(buyer, 'put', path + '/follows/' + seller.publicId).expect(200);
    await call(seller, 'put', path + '/follows/' + buyer.publicId).expect(200);
    const friend = (await open(buyer, { publicId: seller.publicId }).expect(200)).body;
    expect(friend).toMatchObject({ shop: null, lastMessage: null });
    expect(friend.id).not.toBe(thread.id);

    await api.prisma.shop.update({ where: { id: shopId }, data: { status: 'SUSPENDED' } });
    expect((await say(buyer, 'Còn đó không?').expect(409)).body.code).toBe('SHOP_SUSPENDED');
    expect((await call(buyer, 'get', url).expect(200)).body.canSend).toBe(false);
    await open(stranger, { shopId }).expect(409);
  });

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
    expect((await call(a, 'get', thread).expect(200)).body).toMatchObject({
      canSend: false,
      status: 'READ_ONLY',
    });
    // Người lạ không mở được cuộc mới.
    const refused = await call(stranger, 'post', path + '/threads')
      .send({ publicId: a.publicId })
      .expect(409);
    expect(refused.body.code).toBe('SOCIAL_NOT_FRIENDS');
    // Người còn theo dõi gửi tiếp thì thành lời mời mới, đếm lại từ đầu.
    await call(b, 'post', thread + '/messages')
      .send({ clientMessageId: randomUUID(), body: 'Còn đó không?' })
      .expect(200);
    expect((await call(b, 'get', thread).expect(200)).body).toMatchObject({
      status: 'REQUEST_SENT',
      requestLeft: 2,
    });
    expect((await call(a, 'get', thread).expect(200)).body.status).toBe('REQUEST_RECEIVED');
  });

  /** A theo dõi B rồi mở cuộc trò chuyện: trạng thái ban đầu của mọi lời mời. */
  async function invite() {
    const a = await actor();
    const b = await actor();
    await call(a, 'put', path + '/follows/' + b.publicId).expect(200);
    const opened = directThreadSchema.parse(
      (
        await call(a, 'post', path + '/threads')
          .send({ publicId: b.publicId })
          .expect(200)
      ).body,
    );
    expect(opened).toMatchObject({ status: 'REQUEST_SENT', requestLeft: 3, canSend: true });
    const url = path + '/threads/' + opened.id;
    const say = (user: Actor) =>
      call(user, 'post', url + '/messages').send({
        clientMessageId: randomUUID(),
        body: 'Xin chào',
      });
    const view = async (user: Actor) =>
      directThreadSchema.parse((await call(user, 'get', url).expect(200)).body);
    const inbox = async (user: Actor) =>
      (await call(user, 'get', path + '/threads').expect(200)).body as unknown[];
    const events = (type: string) =>
      api.prisma.outboxEvent.count({ where: { type, aggregateId: opened.id } });
    return { a, b, id: opened.id, url, say, view, inbox, events };
  }

  it('lời mời: tối đa 3 tin, chấp nhận thì thành bạn bè và nhắn được cả hai chiều', async () => {
    const { a, b, url, say, view, inbox, events } = await invite();
    // Chưa có tin nào thì người kia chưa thấy gì.
    expect(await inbox(b)).toHaveLength(0);
    for (let i = 0; i < 3; i++) await say(a).expect(200);
    expect((await say(a).expect(409)).body.code).toBe('SOCIAL_REQUEST_LIMIT');
    expect(await view(a)).toMatchObject({ requestLeft: 0, canSend: false });
    expect(await inbox(b)).toMatchObject([{ status: 'REQUEST_RECEIVED', unread: 3 }]);
    expect((await say(b).expect(409)).body.code).toBe('SOCIAL_REQUEST_PENDING');
    expect(await events('social.message_request')).toBe(1);

    const stranger = await actor();
    await call(stranger, 'post', url + '/accept').expect(404);
    await call(stranger, 'post', url + '/decline').expect(404);
    await call(a, 'post', url + '/accept').expect(404);
    await call(a, 'post', url + '/decline').expect(404);

    const accepted = await call(b, 'post', url + '/accept').expect(200);
    expect(directThreadSchema.parse(accepted.body)).toMatchObject({
      status: 'OPEN',
      requestLeft: null,
      canSend: true,
    });
    await call(b, 'post', url + '/accept').expect(200);
    await say(a).expect(200);
    await say(b).expect(200);
    const profile = await call(b, 'get', path + '/profiles/' + a.publicId).expect(200);
    expect(profile.body).toMatchObject({ relation: 'FRIENDS', followerCount: 1 });
    expect(await events('social.request_accepted')).toBe(1);
  });

  it('theo dõi lại từ trang cá nhân cũng là chấp nhận; người gửi đã bỏ theo dõi thì hết hiệu lực', async () => {
    const first = await invite();
    await first.say(first.a).expect(200);
    await call(first.b, 'put', path + '/follows/' + first.a.publicId).expect(200);
    expect((await first.view(first.b)).status).toBe('OPEN');
    expect(await first.events('social.request_accepted')).toBe(1);

    const second = await invite();
    await second.say(second.a).expect(200);
    await call(second.a, 'delete', path + '/follows/' + second.b.publicId).expect(200);
    const stale = await call(second.b, 'post', second.url + '/accept').expect(409);
    expect(stale.body.code).toBe('CONFLICT');
    expect((await second.view(second.b)).status).toBe('READ_ONLY');
  });

  it('từ chối: cuộc mất khỏi danh sách người nhận, người gửi vẫn thấy đang chờ', async () => {
    const { a, b, url, say, view, inbox } = await invite();
    await say(a).expect(200);
    await call(b, 'post', url + '/decline').expect(204);
    await call(b, 'post', url + '/decline').expect(204);
    expect(await inbox(b)).toHaveLength(0);
    await say(a).expect(200);
    expect(await inbox(b)).toHaveLength(0);
    expect(await view(a)).toMatchObject({ status: 'REQUEST_SENT', requestLeft: 1 });
    expect(await inbox(a)).toHaveLength(1);
    await say(a).expect(200);
    expect((await say(a).expect(409)).body.code).toBe('SOCIAL_REQUEST_LIMIT');
    await call(b, 'put', path + '/follows/' + a.publicId).expect(200);
    expect(await inbox(b)).toMatchObject([{ status: 'OPEN', unread: 3 }]);
  });

  it('gửi 4 tin đồng thời chỉ lưu 3; chấp nhận hai lần đồng thời chỉ một thông báo', async () => {
    const { a, b, id, url, say, events } = await invite();
    const sends = await Promise.all([say(a), say(a), say(a), say(a)]);
    expect(sends.map((r) => r.status).sort()).toEqual([200, 200, 200, 409]);
    expect(await api.prisma.directMessage.count({ where: { threadId: id } })).toBe(3);
    expect(await events('social.message_request')).toBe(1);
    const accepts = await Promise.all([
      call(b, 'post', url + '/accept'),
      call(b, 'post', url + '/accept'),
    ]);
    expect(accepts.map((r) => r.status)).toEqual([200, 200]);
    expect(await events('social.request_accepted')).toBe(1);
  });

  /** Server không giải mã được nên ca e2e chỉ cần phong bì đúng hình dạng. */
  const envelope = (senderKeyId: string, recipientKeyId: string): DirectCipher => ({
    v: 1,
    senderKeyId,
    recipientKeyId,
    nonce: randomBytes(24).toString('base64url'),
    ciphertext: randomBytes(80).toString('base64url'),
  });
  const newKey = async (user: Actor) =>
    (
      await call(user, 'put', path + '/keys')
        .send({ publicKey: randomBytes(32).toString('base64url') })
        .expect(200)
    ).body as { keyId: string; publicKey: string };

  it('mã hóa đầu cuối: server chỉ giữ phong bì, chặn khóa sai và chữ thường', async () => {
    const { a, b, id, url, view } = await invite();
    const send = (user: Actor, body: object) =>
      call(user, 'post', url + '/messages').send({ clientMessageId: randomUUID(), ...body });
    // Một bên chưa có khóa thì vẫn gửi chữ thường được.
    const mine = await newKey(a);
    await send(a, { body: 'Tin cũ chữ thường' }).expect(200);
    const theirs = await newKey(b);
    await call(a, 'put', path + '/keys')
      .send({ publicKey: mine.publicKey })
      .expect(200);
    expect(await api.prisma.directKey.count({ where: { userId: a.id } })).toBe(1);
    await call(a, 'put', path + '/keys')
      .send({ publicKey: Buffer.alloc(32).toString('base64url') })
      .expect(400);

    const keys = directKeysSchema.parse((await call(a, 'get', url + '/keys').expect(200)).body);
    expect(keys.mine.map((key) => key.keyId)).toEqual([mine.keyId]);
    expect(keys.peer.map((key) => key.keyId)).toEqual([theirs.keyId]);
    const stranger = await actor();
    await call(stranger, 'get', url + '/keys').expect(404);

    const plain = await send(a, { body: 'Bí mật của tôi' }).expect(409);
    expect(plain.body.code).toBe('DIRECT_ENCRYPTION_REQUIRED');
    const other = await newKey(stranger);
    for (const wrong of [envelope(other.keyId, theirs.keyId), envelope(mine.keyId, other.keyId)]) {
      const refused = await send(a, { cipher: wrong }).expect(409);
      expect(refused.body.code).toBe('DIRECT_KEY_CHANGED');
    }
    await send(a, { body: 'kèm chữ', cipher: envelope(mine.keyId, theirs.keyId) }).expect(400);

    const dto = { clientMessageId: randomUUID(), cipher: envelope(mine.keyId, theirs.keyId) };
    const post = () =>
      call(a, 'post', url + '/messages')
        .send(dto)
        .expect(200);
    const first = directMessageSchema.parse((await post()).body);
    expect(first).toMatchObject({ body: '', cipher: dto.cipher });
    expect((await post()).body.id).toBe(first.id);
    const stored = await api.prisma.$queryRaw<{ body: string; row: string }[]>`
      SELECT body, row_to_json(m)::text AS row FROM direct_messages m WHERE id = ${first.id}::uuid`;
    expect(stored).toHaveLength(1);
    expect(stored[0]!.body).toBe('');
    expect(stored[0]!.row).not.toContain('Bí mật');
    expect(await view(b)).toMatchObject({
      lastMessage: null,
      lastMessageCipher: {
        cipher: dto.cipher,
        clientMessageId: dto.clientMessageId,
        isMine: false,
      },
    });
    // Lời mời vẫn tối đa 3 tin: một tin chữ thường, một tin mã hóa, thêm một là hết.
    await send(a, { cipher: envelope(mine.keyId, theirs.keyId) }).expect(200);
    const over = await send(a, { cipher: envelope(mine.keyId, theirs.keyId) }).expect(409);
    expect(over.body.code).toBe('SOCIAL_REQUEST_LIMIT');
    expect(await api.prisma.directMessage.count({ where: { threadId: id } })).toBe(3);

    // Người nhận đổi khóa: phong bì theo khóa cũ bị từ chối, khóa cũ vẫn còn để đọc tin cũ.
    await call(b, 'post', url + '/accept').expect(200);
    await newKey(b);
    const stale = await send(a, { cipher: envelope(mine.keyId, theirs.keyId) }).expect(409);
    expect(stale.body.code).toBe('DIRECT_KEY_CHANGED');
    const after = directKeysSchema.parse((await call(a, 'get', url + '/keys').expect(200)).body);
    expect(after.peer).toHaveLength(2);
  });

  it('mỗi người chỉ đăng ký được 10 khóa mới một ngày', async () => {
    const a = await actor();
    for (let i = 0; i < 10; i++) await newKey(a);
    await call(a, 'put', path + '/keys')
      .send({ publicKey: randomBytes(32).toString('base64url') })
      .expect(429);
  });

  it('lời mời: người gửi không thấy đã đọc cho tới khi được chấp nhận', async () => {
    const { a, b, url, say } = await invite();
    await say(a).expect(200);
    await call(b, 'post', url + '/read').expect(204);
    const readAt = async (user: Actor) =>
      (await call(user, 'get', url + '/messages').expect(200)).body.items[0].readAt;
    expect(await readAt(a)).toBeNull();
    expect(await readAt(b)).not.toBeNull();
    await call(b, 'post', url + '/accept').expect(200);
    expect(await readAt(a)).not.toBeNull();
  });

  it('cuộc gian hàng không mã hóa: không có khóa, chữ thường vẫn gửi được', async () => {
    const seller = await actor();
    const buyer = await actor();
    const { id: shopId } = await api.prisma.shop.create({
      data: {
        ownerId: seller.id,
        name: 'Nhà Gọn',
        description: 'Đồ dọn nhà',
        pickup: { line: '12 Lê Lợi', district: 'Quận 1', city: 'TP.HCM' },
        district: 'Quận 1',
      },
    });
    const mine = await newKey(buyer);
    const theirs = await newKey(seller);
    const thread = directThreadSchema.parse(
      (
        await call(buyer, 'post', path + '/threads')
          .send({ shopId })
          .expect(200)
      ).body,
    );
    const url = path + '/threads/' + thread.id;
    await call(buyer, 'get', url + '/keys').expect(404);
    await call(buyer, 'post', url + '/messages')
      .send({ clientMessageId: randomUUID(), cipher: envelope(mine.keyId, theirs.keyId) })
      .expect(400);
    await call(buyer, 'post', url + '/messages')
      .send({ clientMessageId: randomUUID(), body: 'Còn hàng không shop?' })
      .expect(200);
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
    // Shop tắt hoa hồng thì bài không còn là quảng cáo.
    catalog.set(item.id, { owner: seller.id, rate: 0 });
    const unpaid = await call(buyer, 'get', posts + '/' + post.body.id).expect(200);
    expect(unpaid.body.affiliate).toBe(false);
    catalog.set(item.id, { owner: seller.id, rate: 8 });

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
