/**
 * E2E Cộng đồng (spec §2–3, dot-1 §6): API thật, DB/Redis thật, kho JPEG trong bộ nhớ.
 * Phiên chính chạy suite này sau migration.
 */
import { randomUUID } from 'node:crypto';
import {
  adminCommunityCommentPageSchema,
  adminCommunityPageSchema,
  COMMUNITY_COMMENTED_EVENT,
  COMMUNITY_MODERATED_EVENT,
  communityCommentPageSchema,
  communityCommentSchema,
  communityPostPageSchema,
  communityPostSchema,
  communityPhotoUploadSchema,
  type UserRole,
} from '@homecare/shared';
import sharp from 'sharp';
import request from 'supertest';
import { createActor, type Actor } from './resale-fixtures';
import { startM4Api } from './m4-fixtures';

const base = '/api/v1/community';
const posts = base + '/posts';
const adminPosts = '/api/v1/admin/community/posts';
const valid = { topic: 'TIP', body: 'Đây là mẹo lau dọn trong nhà.', serviceDomain: 'CLEANING' };

describe('Community (e2e)', () => {
  const objects = new Map<string, Buffer>();
  const catalog = new Map<string, { owner?: string }>();
  let api: Awaited<ReturnType<typeof startM4Api>>;
  let users: string[];

  beforeAll(async () => {
    api = await startM4Api(objects, catalog);
  });
  beforeEach(() => {
    users = [];
  });

  afterEach(async () => {
    if (!api) return;
    const { prisma } = api;
    const rows = await prisma.communityPost.findMany({
      where: { authorId: { in: users } },
      select: { id: true },
    });
    const inPosts = { in: rows.map(({ id }) => id) };
    await prisma.communityView.deleteMany({ where: { postId: inPosts } });
    await prisma.communityReport.deleteMany({ where: { postId: inPosts } });
    await prisma.communityLike.deleteMany({ where: { postId: inPosts } });
    const comments = await prisma.communityComment.findMany({
      where: { postId: inPosts },
      select: { id: true },
    });
    await prisma.outboxEvent.deleteMany({
      where: {
        type: { in: [COMMUNITY_COMMENTED_EVENT, COMMUNITY_MODERATED_EVENT] },
        aggregateId: { in: [...comments, ...rows].map(({ id }) => id) },
      },
    });
    const inComments = { in: comments.map(({ id }) => id) };
    await prisma.communityCommentReport.deleteMany({ where: { commentId: inComments } });
    await prisma.auditLog.deleteMany({
      where: { entityType: 'community_comment', entityId: inComments },
    });
    await prisma.communityComment.deleteMany({ where: { postId: inPosts } });
    await prisma.auditLog.deleteMany({
      where: { entityType: 'community_post', entityId: inPosts },
    });
    await prisma.communityPost.deleteMany({ where: { id: inPosts } });
    const videos = await prisma.communityVideo.findMany({
      where: { ownerId: { in: users } },
      select: { id: true },
    });
    await prisma.outboxEvent.deleteMany({
      where: { aggregateType: 'community_video', aggregateId: { in: videos.map((row) => row.id) } },
    });
    await prisma.communityVideo.deleteMany({ where: { ownerId: { in: users } } });
    await prisma.socialFollow.deleteMany({ where: { followerId: { in: users } } });
    await prisma.socialProfile.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    objects.clear();
    catalog.clear();
  });

  afterAll(async () => {
    await api?.app.close();
  });

  async function actor(role: UserRole, name?: string) {
    const user = await createActor(api.app, role, { name });
    users.push(user.id);
    return user;
  }

  const call = (user: Actor, method: 'get' | 'post' | 'put' | 'delete', path: string) =>
    request(api.http)[method](path).set('Authorization', `Bearer ${user.token}`);

  it('giữ lượt thích duy nhất, che số và bảo vệ URL con khi ẩn hoặc xóa bài', async () => {
    const owner = await actor('CUSTOMER', 'Nguyễn Văn Khang');
    const tech = await actor('TECHNICIAN', 'Trần Thu Hà');
    const admin = await actor('ADMIN');
    const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'blue' } })
      .jpeg()
      .toBuffer();
    const upload = await call(owner, 'post', base + '/photos')
      .attach('photo', jpeg, 'home.jpg')
      .expect(201);
    const { photoKey } = communityPhotoUploadSchema.parse(upload.body);
    await call(tech, 'post', posts)
      .send({ ...valid, photoKeys: [photoKey] })
      .expect(400);
    await call(owner, 'post', posts)
      .send({ ...valid, photoKeys: [`community/${owner.id}/${randomUUID()}.jpg`] })
      .expect(400);

    const body = 'Có thể liên lạc qua 0912 345 678';
    const post = communityPostSchema.parse(
      (
        await call(owner, 'post', posts)
          .send({ ...valid, body, photoKeys: [photoKey] })
          .expect(201)
      ).body,
    );
    const url = posts + '/' + post.id;
    const image = `${base}/media/${post.id}/${post.photos[0]}`;
    expect(post.author).toMatchObject({ name: 'Khang N.', isTechnician: false, avatarPath: null });
    expect(post.body).not.toContain('0912');
    expect(JSON.stringify(post)).not.toContain(owner.id);
    expect(JSON.stringify(post)).not.toContain(photoKey);
    expect(
      (await api.prisma.communityPost.findUniqueOrThrow({ where: { id: post.id } })).body,
    ).toBe(body);

    await call(tech, 'get', image).expect('Cache-Control', 'private, max-age=3600').expect(200);
    await call(tech, 'delete', url).expect(404);
    await call(tech, 'put', url + '/like').expect(200, { liked: true, likeCount: 1 });
    await call(tech, 'put', url + '/like').expect(200, { liked: true, likeCount: 1 });
    await call(tech, 'delete', url + '/like').expect(200, { liked: false, likeCount: 0 });
    await call(tech, 'put', url + '/like').expect(200, { liked: true, likeCount: 1 });

    await call(tech, 'post', url + '/comments')
      .send({ body })
      .expect(201);
    const commentPage = communityCommentPageSchema.parse(
      (await call(owner, 'get', url + '/comments').expect(200)).body,
    );
    const [comment] = commentPage.items;
    expect(comment.author).toMatchObject({
      name: 'Trần Thu Hà',
      isTechnician: true,
      avatarPath: null,
    });
    expect(comment.body).not.toContain('0912');
    await call(owner, 'delete', `${url}/comments/${comment.id}`).expect(404);
    await call(tech, 'delete', `${url}/comments/${comment.id}`).expect(204);
    const detail = communityPostSchema.parse((await call(tech, 'get', url).expect(200)).body);
    expect(detail).toMatchObject({ likeCount: 1, likedByMe: true, commentCount: 0 });

    await call(tech, 'post', url + '/reports')
      .send({ reason: 'Kiểm tra số liên hệ' })
      .expect(204);
    const duplicate = await call(tech, 'post', url + '/reports')
      .send({ reason: 'Gửi lại báo cáo' })
      .expect(409);
    expect(duplicate.body).toMatchObject({ code: 'COMMUNITY_REPORT_EXISTS' });
    await call(tech, 'get', adminPosts).expect(403);
    const moderation = adminPosts + '/' + post.id + '/moderate';
    await call(admin, 'post', moderation)
      .send({ hidden: true, wasHidden: false, reason: 'Cần xem xét' })
      .expect(204);
    // Admin thứ hai bác báo cáo trên màn hình cũ: không được làm bài hiện lại.
    await call(admin, 'post', moderation)
      .send({ hidden: false, wasHidden: false, reason: 'Bác báo cáo' })
      .expect(409);
    const hidden = adminCommunityPageSchema.parse(
      (await call(admin, 'get', adminPosts).query({ filter: 'HIDDEN' }).expect(200)).body,
    );
    expect(hidden.items.find(({ id }) => id === post.id)).toMatchObject({
      hidden: true,
      openReports: [],
    });
    await call(tech, 'get', url).expect(404);
    await call(tech, 'get', image).expect(404);
    await call(tech, 'get', url + '/comments').expect(404);
    await call(tech, 'post', url + '/reports')
      .send({ reason: 'Báo cáo' })
      .expect(404);
    await call(owner, 'post', url + '/comments')
      .send({ body })
      .expect(404);
    await call(owner, 'put', url + '/like').expect(404);
    const ownerView = communityPostSchema.parse((await call(owner, 'get', url).expect(200)).body);
    expect(ownerView.hidden).toBe(true);
    await call(owner, 'get', image).expect(200);
    await call(admin, 'get', image).expect(200);

    await call(admin, 'post', moderation)
      .send({ hidden: false, wasHidden: true, reason: 'Đã kiểm tra' })
      .expect(204);
    await call(tech, 'get', image).expect(200);
    // Bài đang bị ẩn: người khác không xóa được, chủ bài thì được.
    await call(admin, 'post', moderation)
      .send({ hidden: true, wasHidden: false, reason: 'Ẩn lại' })
      .expect(204);
    await call(tech, 'delete', url).expect(404);
    await call(owner, 'delete', url).expect(204);
    await call(owner, 'get', image).expect(404);
    await call(admin, 'get', image).expect(404);
    const audit = await api.prisma.auditLog.findMany({
      where: { entityId: post.id },
      select: { action: true },
    });
    expect(audit.map(({ action }) => action).sort()).toEqual([
      'community.post_created',
      'community.post_deleted',
      'community.post_hidden',
      'community.post_hidden',
      'community.post_restored',
    ]);
  });

  it('trả lời bình luận một tầng, gắn món đang bán, báo đúng người và xóa cả nhánh', async () => {
    const owner = await actor('CUSTOMER', 'Nguyễn Văn Khang');
    const asker = await actor('CUSTOMER', 'Trần Thu Hà');
    const helper = await actor('CUSTOMER', 'Lê Minh Anh');
    const create = async (user: Actor, url: string, body: object, status = 201) =>
      (await call(user, 'post', url).send(body).expect(status)).body;
    const post = communityPostSchema.parse(
      await create(owner, posts, {
        topic: 'HOME_TOUR',
        title: 'Góc bếp sau một ngày dọn',
        body: 'Dọn cả ngày mới được vậy, khoe mọi người chút.',
      }),
    );
    expect(post).toMatchObject({ topic: 'HOME_TOUR', title: 'Góc bếp sau một ngày dọn' });
    expect(post).toMatchObject({ item: null, affiliate: false });
    const url = posts + '/' + post.id + '/comments';
    const comment = async (user: Actor, body: object) =>
      communityCommentSchema.parse(await create(user, url, body));

    const root = await comment(asker, { body: 'Bạn mua kệ gia vị ở đâu vậy?' });
    expect(root).toMatchObject({ parentId: null, replyToName: null, item: null });
    const shelf = randomUUID();
    catalog.set(shelf, { owner: owner.id });
    const item = { kind: 'PRODUCT', id: shelf };
    const answer = await comment(owner, { body: 'Loại này nè', replyTo: root.id, item });
    expect(answer).toMatchObject({ parentId: root.id, replyToName: null });
    expect(answer.item).toMatchObject({ ref: item, availability: 'AVAILABLE' });
    // Trả lời một câu trả lời: vẫn ở nhánh gốc và ghi tên người được trả lời. Chỉ gửi món cũng được.
    const nested = await comment(helper, { replyTo: answer.id, item });
    expect(nested).toMatchObject({ parentId: root.id, replyToName: 'Khang N.', body: '' });

    await create(asker, url, { body: '   ' }, 400);
    await create(asker, url, { body: 'Ai đó', replyTo: randomUUID() }, 404);
    await create(asker, url, { item: { kind: 'PRODUCT', id: randomUUID() } }, 409);
    const elsewhere = await create(owner, posts, { body: 'Một bài khác của mình' });
    await create(
      asker,
      posts + '/' + elsewhere.id + '/comments',
      { body: 'Nhầm', replyTo: root.id },
      404,
    );

    const events = await api.prisma.outboxEvent.findMany({
      where: {
        type: COMMUNITY_COMMENTED_EVENT,
        aggregateId: { in: [root.id, answer.id, nested.id] },
      },
      orderBy: { createdAt: 'asc' },
    });
    // Mỗi người tối đa một tin cho một bình luận: chủ bài đồng thời là người được trả lời thì chỉ nhận một.
    expect(events.map(({ payload }) => payload)).toEqual([
      { postId: post.id, name: 'Hà T.', postAuthorId: owner.id, repliedUserId: null },
      { postId: post.id, name: 'Khang N.', postAuthorId: null, repliedUserId: asker.id },
      { postId: post.id, name: 'Anh L.', postAuthorId: null, repliedUserId: owner.id },
    ]);

    await call(helper, 'delete', `${url}/${root.id}`).expect(404);
    await call(asker, 'delete', `${url}/${root.id}`).expect(204);
    const left = communityCommentPageSchema.parse((await call(owner, 'get', url)).body);
    expect(left.items).toEqual([]);
    const detail = await call(owner, 'get', posts + '/' + post.id).expect(200);
    expect(detail.body.commentCount).toBe(0);
  });

  it('từ chối nội dung vi phạm rõ, giữ bài đáng ngờ tới khi admin duyệt', async () => {
    const owner = await actor('CUSTOMER');
    const reader = await actor('CUSTOMER');
    const admin = await actor('ADMIN');
    const refused = await call(owner, 'post', posts)
      .send({ ...valid, title: 'Chơi nổ hũ', body: 'Nhận thưởng mỗi ngày tại nhà' })
      .expect(422);
    expect(refused.body).toMatchObject({ code: 'CONTENT_BLOCKED' });
    expect(refused.body.message).toContain('cờ bạc');
    expect(await api.prisma.communityPost.count({ where: { authorId: owner.id } })).toBe(0);

    const post = communityPostSchema.parse(
      (
        await call(owner, 'post', posts)
          .send({ ...valid, body: 'Ghé shopcuatoi.com để xem thêm mẹo dọn nhà' })
          .expect(201)
      ).body,
    );
    expect(post).toMatchObject({ hidden: true, moderation: 'PENDING' });
    expect(post.moderationNote).toContain('liên kết');
    const url = posts + '/' + post.id;
    await call(reader, 'get', url).expect(404);
    const feed = async () =>
      communityPostPageSchema
        .parse((await call(reader, 'get', posts).query({ author: post.author.publicId })).body)
        .items.map(({ id }) => id);
    expect(await feed()).toEqual([]);

    const pending = adminCommunityPageSchema.parse(
      (await call(admin, 'get', adminPosts).query({ filter: 'PENDING' }).expect(200)).body,
    );
    expect(pending.items.find(({ id }) => id === post.id)).toMatchObject({
      moderation: 'PENDING',
      flags: ['LINK'],
    });
    const moderation = `${adminPosts}/${post.id}/moderate`;
    const decide = (hidden: boolean, wasHidden: boolean, wasPending: boolean) =>
      call(admin, 'post', moderation).send({ hidden, wasHidden, wasPending, reason: 'Đã xem' });
    await call(owner, 'post', moderation).send({ hidden: false }).expect(403);
    await decide(true, true, true).expect(204);
    // Admin khác vẫn đang nhìn thấy "chờ duyệt": không được mở lại bài vừa bị ẩn.
    await decide(false, true, true).expect(409);
    await decide(false, true, false).expect(204);
    expect(await feed()).toEqual([post.id]);
    const told = await api.prisma.outboxEvent.findMany({
      where: { type: COMMUNITY_MODERATED_EVENT, aggregateId: post.id },
      orderBy: { createdAt: 'asc' },
    });
    const about = { userId: owner.id, postId: post.id, target: 'POST', reason: 'Đã xem' };
    expect(told.map(({ payload }) => payload)).toEqual([
      { ...about, outcome: 'REMOVED' },
      { ...about, outcome: 'APPROVED' },
    ]);
  });

  it('Dành cho bạn: theo bạn bè và sở thích, bài đã xem lùi lại, không quan tâm thì mất, bài ẩn không lọt', async () => {
    const [friend, cook, planter, me, other] = await Promise.all(
      [1, 2, 3, 4, 5].map(() => actor('CUSTOMER')),
    );
    const write = async (who: Actor, body: string) =>
      communityPostSchema.parse(
        (await call(who, 'post', posts).send({ topic: 'DAILY', body }).expect(201)).body,
      );
    const fromFriend = await write(friend, 'Hôm nay cả nhà đi chơi về muộn quá');
    const kitchen = await write(cook, 'Mẹo rửa nồi chảo cháy mà không trầy');
    const plants = await write(planter, 'Chậu cây cạnh cửa sổ lớn nhanh ghê');
    const held = await write(cook, 'Xem mẹo bếp ở trangla.com nha mọi người');
    const follow = (who: Actor, publicId: string) =>
      call(who, 'put', '/api/v1/social/follows/' + publicId).expect(200);
    const mine = await call(me, 'get', '/api/v1/social/me').expect(200);
    await follow(me, fromFriend.author.publicId);
    await follow(friend, mine.body.publicId);
    await call(me, 'put', `${posts}/${plants.id}/like`).expect(200);
    await call(me, 'delete', `${posts}/${plants.id}/like`).expect(200);
    await call(me, 'post', `${posts}/${kitchen.id}/comments`)
      .send({ body: 'Nồi nhà mình cũng cháy hoài' })
      .expect(201);
    const secondKitchen = await write(cook, 'Dao cùn thì mài lại, đừng cố cắt đồ trong bếp');

    const known = [fromFriend, kitchen, plants, held, secondKitchen].map(({ id }) => id);
    const forYou = async (who: Actor) =>
      communityPostPageSchema
        .parse(
          (await call(who, 'get', posts).query({ feed: 'FOR_YOU', limit: 50 }).expect(200)).body,
        )
        .items.filter(({ id }) => known.includes(id));
    const first = await forYou(me);
    // Sở thích đứng trên bạn bè, bạn bè đứng trên bài lạ.
    expect(first[0]).toMatchObject({
      id: secondKitchen.id,
      reason: { code: 'INTEREST', category: 'KITCHEN' },
    });
    expect(first[1]).toMatchObject({ id: fromFriend.id, reason: { code: 'FRIEND' } });
    // Bài đang chờ duyệt không lọt vào bảng tin của người khác; bỏ thích thì không còn tính là quan tâm.
    expect(first.map(({ id }) => id)).not.toContain(held.id);
    expect((await forYou(other)).every(({ reason }) => reason === null)).toBe(true);
    const signals = await api.prisma.marketSignal.findMany({ where: { userId: me.id } });
    expect(signals).toMatchObject([{ type: 'COMMENT', kind: 'POST', category: 'KITCHEN' }]);

    // Đọc bài hợp sở thích rồi thì bài khác lên trước; lượt đọc bài chữ không làm tăng lượt xem.
    await call(me, 'post', `${posts}/${secondKitchen.id}/views`).expect(200, { viewCount: 0 });
    expect((await forYou(me))[0].id).toBe(fromFriend.id);
    await call(me, 'post', `${posts}/${secondKitchen.id}/dismiss`).expect(204);
    expect((await forYou(me)).map(({ id }) => id)).not.toContain(secondKitchen.id);
    await call(me, 'get', `${posts}/${secondKitchen.id}`).expect(200);
    await call(me, 'post', `${posts}/${held.id}/dismiss`).expect(404);
    await api.prisma.marketSignal.deleteMany({ where: { userId: { in: users } } });
  });

  it('bình luận: chờ duyệt thì chỉ người viết thấy và chưa báo ai, đủ ba báo cáo thì tự ẩn một lần', async () => {
    const owner = await actor('CUSTOMER');
    const writer = await actor('CUSTOMER');
    const admin = await actor('ADMIN');
    const readers = await Promise.all([1, 2, 3, 4].map(() => actor('CUSTOMER')));
    const post = communityPostSchema.parse(
      (await call(owner, 'post', posts).send(valid).expect(201)).body,
    );
    const url = `${posts}/${post.id}/comments`;
    const say = async (user: Actor, body: object) =>
      communityCommentSchema.parse((await call(user, 'post', url).send(body).expect(201)).body);
    const seenBy = async (user: Actor) =>
      communityCommentPageSchema
        .parse((await call(user, 'get', url).expect(200)).body)
        .items.map(({ id }) => id);
    const announced = (id: string) =>
      api.prisma.outboxEvent.count({ where: { type: COMMUNITY_COMMENTED_EVENT, aggregateId: id } });

    await call(writer, 'post', url).send({ body: 'l.ồ.n gì vậy' }).expect(422);
    const held = await say(writer, { body: 'Làm ăn vcl' });
    expect(held.moderation).toBe('PENDING');
    expect(await seenBy(writer)).toEqual([held.id]);
    expect(await seenBy(readers[0])).toEqual([]);
    expect(await announced(held.id)).toBe(0);
    expect((await call(owner, 'get', posts + '/' + post.id)).body.commentCount).toBe(0);
    await call(readers[0], 'post', url).send({ body: 'Đáp lại', replyTo: held.id }).expect(404);

    const queue = '/api/v1/admin/community/comments';
    await call(writer, 'get', queue).expect(403);
    const listed = adminCommunityCommentPageSchema.parse(
      (await call(admin, 'get', queue).query({ filter: 'PENDING' }).expect(200)).body,
    );
    expect(listed.items.find(({ id }) => id === held.id)).toMatchObject({
      postId: post.id,
      flags: ['PROFANITY'],
    });
    const decide = (id: string, body: object) =>
      call(admin, 'post', `${queue}/${id}/moderate`).send({ reason: 'Đã xem', ...body });
    await decide(held.id, { hidden: false, wasHidden: true, wasPending: true }).expect(204);
    expect(await seenBy(readers[0])).toEqual([held.id]);
    expect(await announced(held.id)).toBe(1);

    const calm = await say(writer, { body: 'Mình thấy bình thường mà' });
    const reply = await say(owner, { body: 'Cảm ơn bạn nhé', replyTo: calm.id });
    const report = (user: Actor, status = 204) =>
      call(user, 'post', `${url}/${calm.id}/reports`)
        .send({ reason: 'Không phù hợp' })
        .expect(status);
    await report(readers[0]);
    expect((await report(readers[0], 409)).body.code).toBe('COMMUNITY_COMMENT_REPORT_EXISTS');
    await report(readers[1]);
    expect(await seenBy(readers[3])).toContain(calm.id);
    await report(readers[2]);
    // Gốc bị tạm ẩn thì nhánh trả lời cũng khuất với người khác.
    expect(await seenBy(readers[3])).toEqual([held.id]);
    expect(await seenBy(writer)).toEqual([held.id, calm.id, reply.id]);
    await decide(calm.id, { hidden: false, wasHidden: true, wasPending: true }).expect(204);
    // Đã được admin duyệt: báo cáo thêm vào hàng chờ nhưng không tự ẩn nữa.
    await report(readers[3]);
    await report(owner);
    await report(admin, 403);
    expect(await seenBy(readers[3])).toEqual([held.id, calm.id, reply.id]);
    expect(await announced(calm.id)).toBe(1);
  });

  it('giấu bài chưa xử lý, lọc bảng tin và kiểm chữ ký, Range, lượt xem', async () => {
    const owner = await actor('CUSTOMER');
    const viewer = await actor('TECHNICIAN');
    const status = await call(owner, 'post', base + '/videos')
      .attach('video', Buffer.from('fixture'), 'video.mp4')
      .expect(201);
    const videoId = status.body.videoId as string;
    await call(viewer, 'get', base + '/videos/' + videoId).expect(404);
    const post = communityPostSchema.parse(
      (
        await call(owner, 'post', posts)
          .send({ ...valid, videoId })
          .expect(201)
      ).body,
    );
    const postUrl = posts + '/' + post.id;
    expect(post.video?.status).toBe('PROCESSING');
    await call(viewer, 'get', postUrl).expect(404);
    await call(viewer, 'post', postUrl + '/views').expect(404);
    await call(viewer, 'put', '/api/v1/social/follows/' + post.author.publicId).expect(200);
    const filtered = () =>
      call(viewer, 'get', posts)
        .query({ kind: 'VIDEO', author: post.author.publicId, feed: 'FOLLOWING' })
        .expect(200);
    expect((await filtered()).body.items).toEqual([]);

    const playKey = 'fixture/play.mp4';
    const posterKey = 'fixture/poster.jpg';
    objects.set(playKey, Buffer.from('0123456789'));
    objects.set(posterKey, Buffer.from('poster'));
    await api.prisma.communityVideo.update({
      where: { id: videoId },
      data: { status: 'READY', playKey, posterKey, width: 640, height: 360, durationSeconds: 1 },
    });
    const [visible] = communityPostPageSchema.parse((await filtered()).body).items;
    expect(visible).toMatchObject({ id: post.id, relation: 'FOLLOWING' });
    const play = '/api/v1' + visible.video!.path!;
    await request(api.http)
      .get(play)
      .set('Range', 'bytes=2-4')
      .expect(206)
      .expect('Content-Range', 'bytes 2-4/10')
      .expect('Content-Length', '3');
    await request(api.http).get(play).set('Range', 'bytes=10-').expect(416);
    // Trong cùng một giờ đường dẫn không đổi và được máy người xem nhớ, lướt ngược lại không phải tải lại.
    const cached = await request(api.http).get(play).set('Range', 'bytes=0-').expect(206);
    expect(cached.headers['cache-control']).toMatch(/^private, max-age=\d+, immutable$/);
    expect(cached.headers.etag).toBeTruthy();
    await request(api.http)
      .get(play.replace(/signature=.+/, 'signature=invalid'))
      .expect(404);
    await call(owner, 'post', postUrl + '/views').expect(200, { viewCount: 0 });
    const views = await Promise.all(
      [1, 2].map(() => call(viewer, 'post', postUrl + '/views').expect(200)),
    );
    expect(views.map((result) => result.body.viewCount)).toEqual([1, 1]);
    await call(owner, 'delete', postUrl).expect(204);
    await request(api.http).get(play).expect(404);
  });

  it('lọc và dùng con trỏ, giữ hạn mức DB với các lần gửi đồng thời', async () => {
    const owner = await actor('CUSTOMER');
    const tech = await actor('TECHNICIAN');
    await request(api.http).get(posts).expect(401);
    await call(owner, 'post', posts)
      .send({ ...valid, authorId: tech.id })
      .expect(400);

    const deleted = communityPostSchema.parse(
      (await call(owner, 'post', posts).send(valid).expect(201)).body,
    );
    await call(owner, 'delete', posts + '/' + deleted.id).expect(204);
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        call(owner, 'post', posts).send({ ...valid, topic: 'BEFORE_AFTER', body: valid.body + i }),
      ),
    );
    expect(results.map(({ status }) => status).sort()).toEqual([201, 201, 201, 201, 429]);
    const post = communityPostSchema.parse(results.find(({ status }) => status === 201)?.body);

    const first = communityPostPageSchema.parse(
      (await call(tech, 'get', posts).query({ topic: 'BEFORE_AFTER', limit: 1 }).expect(200)).body,
    );
    expect(first.items[0].topic).toBe('BEFORE_AFTER');
    const second = communityPostPageSchema.parse(
      (
        await call(tech, 'get', posts)
          .query({ topic: 'BEFORE_AFTER', limit: 1, cursor: first.nextCursor })
          .expect(200)
      ).body,
    );
    expect(second.items[0].id).not.toBe(first.items[0].id);
    expect(second.items[0].createdAt <= first.items[0].createdAt).toBe(true);

    // Một bình luận đã xóa vẫn dùng lượt của cửa sổ giờ.
    await api.prisma.communityComment.createMany({
      data: Array.from({ length: 29 }, (_, i) => ({
        postId: post.id,
        authorId: tech.id,
        authorRole: 'TECHNICIAN',
        body: `Bình luận ${i}`,
        deletedAt: i === 0 ? new Date() : null,
      })),
    });
    const url = posts + '/' + post.id + '/comments';
    const comments = await Promise.all(
      Array.from({ length: 3 }, () => call(tech, 'post', url).send({ body: 'Bình luận hợp lệ' })),
    );
    expect(comments.map(({ status }) => status).sort()).toEqual([201, 429, 429]);
  });
});
