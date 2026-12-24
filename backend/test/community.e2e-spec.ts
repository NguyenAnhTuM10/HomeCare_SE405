/**
 * E2E Cộng đồng (spec §2–3, dot-1 §6): API thật, DB/Redis thật, kho JPEG trong bộ nhớ.
 * Phiên chính chạy suite này sau migration.
 */
import { randomUUID } from 'node:crypto';
import {
  adminCommunityPageSchema,
  communityCommentPageSchema,
  communityPostPageSchema,
  communityPostSchema,
  communityPhotoUploadSchema,
  type UserRole,
} from '@homecare/shared';
import sharp from 'sharp';
import request from 'supertest';
import { createActor, memoryStorage, startApi, type Actor } from './resale-fixtures';

const base = '/api/v1/community';
const posts = base + '/posts';
const adminPosts = '/api/v1/admin/community/posts';
const valid = { topic: 'TIP', body: 'Đây là mẹo lau dọn trong nhà.', serviceDomain: 'CLEANING' };

describe('Community (e2e)', () => {
  const objects = new Map<string, Buffer>();
  let api: Awaited<ReturnType<typeof startApi>>;
  let users: string[];

  beforeAll(async () => {
    api = await startApi(memoryStorage(objects));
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
    await prisma.communityReport.deleteMany({ where: { postId: inPosts } });
    await prisma.communityLike.deleteMany({ where: { postId: inPosts } });
    await prisma.communityComment.deleteMany({ where: { postId: inPosts } });
    await prisma.auditLog.deleteMany({
      where: { entityType: 'community_post', entityId: inPosts },
    });
    await prisma.communityPost.deleteMany({ where: { id: inPosts } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    objects.clear();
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
    expect(post.author).toEqual({ name: 'Khang N.', isTechnician: false });
    expect(post.body).not.toContain('0912');
    expect(JSON.stringify(post)).not.toContain(owner.id);
    expect(JSON.stringify(post)).not.toContain(photoKey);
    expect(
      (await api.prisma.communityPost.findUniqueOrThrow({ where: { id: post.id } })).body,
    ).toBe(body);

    await call(tech, 'get', image).expect('Cache-Control', 'private, no-store').expect(200);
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
    expect(comment.author).toEqual({ name: 'Trần Thu Hà', isTechnician: true });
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
