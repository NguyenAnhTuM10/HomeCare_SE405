/** Unit test publishIfVisible: chỉ phát lần đầu bài hiện với mọi người. */
import { COMMUNITY_POST_PUBLISHED_EVENT } from '@homecare/shared';
import type { OutboxService } from '../../../common/outbox/outbox.service';
import type { DbClient, PrismaService } from '../../../common/prisma/prisma.service';
import type { CommunityPublishRepository } from '../repository/community-publish.repository';
import type { CommunityVideoRepository } from '../repository/community-video.repository';
import { CommunityPublishService } from './community-publish.service';

const tx = {} as DbClient;
const shown = {
  authorId: 'author',
  hiddenAt: null as Date | null,
  deletedAt: null as Date | null,
  video: null as { status: string } | null,
};

function setup(post: Partial<typeof shown> = {}) {
  let published = false;
  const repo = {
    lockForPublish: jest.fn().mockResolvedValue({ ...shown, ...post }),
    markPublished: jest.fn(async () => {
      if (published) return false;
      published = true;
      return true;
    }),
  };
  const outbox = { enqueue: jest.fn() };
  const service = new CommunityPublishService(
    {} as PrismaService,
    repo as unknown as CommunityPublishRepository,
    {} as CommunityVideoRepository,
    outbox as unknown as OutboxService,
  );
  return { service, repo, outbox };
}

describe('publishIfVisible', () => {
  it('gọi hai lần chỉ phát một sự kiện, trong đúng transaction', async () => {
    const { service, outbox } = setup();
    await service.publishIfVisible('post', tx);
    await service.publishIfVisible('post', tx);
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledWith(tx, {
      type: COMMUNITY_POST_PUBLISHED_EVENT,
      aggregateType: 'community_post',
      aggregateId: 'post',
      payload: { postId: 'post', authorId: 'author' },
    });
  });

  it.each([
    ['bị giữ hoặc bị ẩn', { hiddenAt: new Date() }],
    ['đã xóa', { deletedAt: new Date() }],
    ['video đang xử lý', { video: { status: 'PROCESSING' } }],
    ['video hỏng', { video: { status: 'FAILED' } }],
  ])('không phát khi bài %s', async (_name, post) => {
    const { service, repo, outbox } = setup(post);
    await service.publishIfVisible('post', tx);
    expect(repo.markPublished).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('phát khi video đã sẵn sàng; không có bài thì bỏ qua', async () => {
    const ready = setup({ video: { status: 'READY' } });
    await ready.service.publishIfVisible('post', tx);
    expect(ready.outbox.enqueue).toHaveBeenCalledTimes(1);
    const none = setup();
    none.repo.lockForPublish.mockResolvedValue(null);
    await none.service.publishIfVisible('post', tx);
    expect(none.outbox.enqueue).not.toHaveBeenCalled();
  });
});
