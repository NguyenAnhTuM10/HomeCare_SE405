/**
 * E2E báo bài mới: API thật, worker thật (relay, listener), processor được gọi tay trên job trong hàng đợi để
 * kiểm được cả trường hợp "chưa ai nhận".
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { communityPostSchema, COMMUNITY_POST_PUBLISHED_EVENT } from '@homecare/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { TestingModule } from '@nestjs/testing';
import type { Job, Queue } from 'bullmq';
import request from 'supertest';
import { OutboxRelay } from '../src/common/outbox/outbox.relay';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { getQueueToken } from '../src/infra/queue';
import { POST_FANOUT_JOB } from '../src/modules/community/processor/post-fanout.job';
import { PostFanoutProcessor } from '../src/modules/community/processor/post-fanout.processor';
import { CommunityPublishService } from '../src/modules/community/service/community-publish.service';
import { createActor, memoryStorage, startApi, startWorker, type Actor } from './resale-fixtures';

const posts = '/api/v1/community/posts';
const adminPosts = '/api/v1/admin/community/posts';
const valid = { topic: 'TIP', body: 'Gọi 0912 345 678 để hỏi mẹo lau dọn trong nhà.' };

describe('Post notifications (e2e)', () => {
  let app: NestExpressApplication;
  let worker: TestingModule;
  let http: Server;
  let prisma: PrismaService;
  let queue: Queue;
  let author: Actor;
  let follower: Actor;
  let friend: Actor;
  let stranger: Actor;

  beforeAll(async () => {
    ({ app, http, prisma } = await startApi(memoryStorage(new Map())));
    worker = await startWorker();
    queue = worker.get<Queue>(getQueueToken(POST_FANOUT_JOB.queueName));
    // Bỏ sự kiện các file e2e khác để lại, nếu không lượt drain đầu phải phát hết.
    await prisma.outboxEvent.updateMany({
      where: { publishedAt: null },
      data: { publishedAt: new Date() },
    });
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await worker?.close();
    await app?.close();
  });

  beforeEach(async () => {
    [author, follower, friend, stranger] = await Promise.all(
      ['Trần Thu Hà', 'Lê Minh Anh', 'Phạm Quốc Bảo', 'Nguyễn Văn Khang'].map((name) =>
        createActor(app, 'CUSTOMER', { name }),
      ),
    );
    await prisma.socialFollow.createMany({
      data: [
        { followerId: follower.id, followingId: author.id },
        { followerId: friend.id, followingId: author.id },
        { followerId: author.id, followingId: friend.id },
      ],
    });
  });

  const call = (user: Actor, url: string, body: object) =>
    request(http).post(url).set('Authorization', `Bearer ${user.token}`).send(body);

  const publish = async (body: object = {}) =>
    communityPostSchema.parse((await call(author, posts, { ...valid, ...body }).expect(201)).body);

  /** Phát hết outbox rồi chạy các job báo bài mới đang chờ. */
  const drain = async () => {
    const relay = worker.get(OutboxRelay);
    while ((await relay.tick()) > 0);
    const processor = worker.get(PostFanoutProcessor);
    for (const job of await queue.getJobs(['waiting', 'prioritized', 'delayed'])) {
      await processor.process(job as Job);
      await job.remove();
    }
  };

  const received = async (user: Actor) =>
    (
      await prisma.notification.findMany({
        where: { userId: user.id, type: { in: ['community.new_post', 'community.friend_post'] } },
        orderBy: { createdAt: 'asc' },
      })
    ).map(({ type, data }) => ({ type, postId: (data as { postId: string }).postId }));

  const everyone = () => Promise.all([follower, friend, stranger, author].map(received));

  it('báo người theo dõi trong app, bạn bè có thêm push; giao lại không tạo tin thứ hai', async () => {
    const post = await publish();
    await drain();
    const expected = [
      [{ type: 'community.new_post', postId: post.id }],
      [{ type: 'community.friend_post', postId: post.id }],
      [],
      [],
    ];
    expect(await everyone()).toEqual(expected);

    const note = await prisma.notification.findFirstOrThrow({
      where: { userId: friend.id, type: 'community.friend_post' },
      include: { deliveries: true },
    });
    expect(note.title).toBe('Hà T. vừa đăng bài mới');
    expect(note.body).not.toContain('0912');
    expect(note.body.length).toBeLessThanOrEqual(80);
    expect(note.deliveries.map((row) => row.channel).sort()).toEqual(['PUSH', 'REALTIME']);
    const plain = await prisma.notificationDelivery.findMany({
      where: { notification: { userId: follower.id, type: 'community.new_post' } },
    });
    expect(plain.map((row) => row.channel)).toEqual(['REALTIME']);

    await prisma.outboxEvent.updateMany({
      where: { type: COMMUNITY_POST_PUBLISHED_EVENT, aggregateId: post.id },
      data: { publishedAt: null },
    });
    await drain();
    expect(await everyone()).toEqual(expected);
  });

  it('bài bị giữ chỉ báo sau khi admin duyệt; ẩn rồi hiện lại không báo thêm', async () => {
    const admin = await createActor(app, 'ADMIN');
    const post = await publish({ body: 'Ghé shopcuatoi.com để xem thêm mẹo dọn nhà' });
    await drain();
    expect(await everyone()).toEqual([[], [], [], []]);

    const decide = (hidden: boolean, wasHidden: boolean) =>
      call(admin, `${adminPosts}/${post.id}/moderate`, {
        hidden,
        wasHidden,
        reason: 'Đã xem',
      }).expect(204);
    await decide(false, true);
    await drain();
    expect(await received(follower)).toHaveLength(1);
    expect(await received(friend)).toHaveLength(1);

    await decide(true, false);
    await decide(false, true);
    await drain();
    expect(await received(follower)).toHaveLength(1);
    expect(await received(friend)).toHaveLength(1);
    const events = await prisma.outboxEvent.count({
      where: { type: COMMUNITY_POST_PUBLISHED_EVENT, aggregateId: post.id },
    });
    expect(events).toBe(1);
  });

  it('bài video đang xử lý chưa báo; video xong mới báo một lần', async () => {
    const sourceKey = `community-video/source/${randomUUID()}`;
    const video = await prisma.communityVideo.create({ data: { ownerId: author.id, sourceKey } });
    const post = await publish({ videoId: video.id });
    await drain();
    expect(await everyone()).toEqual([[], [], [], []]);

    const ready = {
      playKey: 'play',
      posterKey: 'poster',
      durationSeconds: 5,
      width: 720,
      height: 1280,
    };
    const publisher = worker.get(CommunityPublishService);
    expect(await publisher.markVideoReady(video.id, sourceKey, ready)).toBe(true);
    // Job chạy lại: video không còn PROCESSING nên không phát lần nữa.
    expect(await publisher.markVideoReady(video.id, sourceKey, ready)).toBe(false);
    await drain();
    expect(await received(follower)).toEqual([{ type: 'community.new_post', postId: post.id }]);
    const note = await prisma.notification.findFirstOrThrow({
      where: { userId: follower.id, type: 'community.new_post' },
    });
    expect(note.title).toBe('Hà T. vừa đăng video mới');
  });

  it('một tác giả chỉ báo cho cùng một người 3 bài trong 24 giờ', async () => {
    const sent: string[] = [];
    for (let i = 1; i <= 4; i += 1) {
      sent.push((await publish({ body: `Mẹo dọn nhà số ${i} cho cả nhà cùng làm` })).id);
      await drain();
    }
    for (const user of [follower, friend])
      expect((await received(user)).map(({ postId }) => postId)).toEqual(sent.slice(0, 3));
  });
});
