/**
 * Unit test service Cộng đồng (spec §2): ẩn bài chặn thao tác con và khóa hạn mức trước khi đếm.
 * Mock các ranh giới DB/kho; suite e2e kiểm hiệu lực của câu lệnh thật.
 */
import type { AuditService } from '../../../common/audit/audit.service';
import type { OutboxService } from '../../../common/outbox/outbox.service';
import type { DbClient, PrismaService } from '../../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../identity';
import type { MarketInterestService, MarketItemService } from '../../market';
import type { PeopleDirectoryService } from '../../people';
import type { CommunityVideoService } from './community-video.service';
import type { CommunityRepository } from '../repository/community.repository';
import type { CommunityPhotoService } from './community-photo.service';
import { CommunityAccessService } from './community-access.service';
import { CommunityCommentService } from './community-comment.service';
import { CommunityPresenter } from './community-presenter.service';
import type { CommunityPublishService } from './community-publish.service';
import type { CommunityModerationRepository } from '../repository/community-moderation.repository';
import type { CommunityFeedService } from './community-feed.service';
import { CommunityScreeningService } from './community-screening.service';
import { CommunityService } from './community.service';

const user: AuthenticatedUser = { id: 'customer', role: 'CUSTOMER', sessionId: 'session' };
const id = 'some-post';

function setup() {
  const tx = {} as DbClient;
  const prisma = {
    $transaction: jest.fn((callback: (client: DbClient) => unknown) => callback(tx)),
  };
  const repo = {
    lockPost: jest.fn().mockResolvedValue(undefined),
    lockUser: jest.fn().mockResolvedValue(undefined),
    findVisible: jest.fn(),
    countRecentPosts: jest.fn(),
    countRecentComments: jest.fn(),
    createPost: jest.fn(),
    createComment: jest.fn(),
    setLike: jest.fn(),
    createReport: jest.fn(),
    listComments: jest.fn(),
    postStats: jest.fn(),
  };
  const users = {
    people: jest.fn(),
    relations: jest.fn().mockResolvedValue(new Map([[user.id, 'SELF']])),
  };
  repo.postStats = jest.fn().mockResolvedValue({ counts: new Map(), liked: new Set() });
  const photos = { assertUploaded: jest.fn(), read: jest.fn() };
  const audit = { record: jest.fn() };
  const outbox = { enqueue: jest.fn() };
  const posts = repo as unknown as CommunityRepository;
  const people = users as unknown as PeopleDirectoryService;
  const market = {
    cards: jest.fn().mockResolvedValue([]),
    owned: jest.fn().mockResolvedValue([]),
  } as MarketItemService;
  const videos = {} as CommunityVideoService;
  const access = new CommunityAccessService(posts, market, audit as unknown as AuditService);
  const presenter = new CommunityPresenter(posts, people, market, videos);
  const history = {
    countStrikes: jest.fn().mockResolvedValue(0),
    countSameBody: jest.fn().mockResolvedValue(0),
    countOpenReports: jest.fn().mockResolvedValue(0),
    hold: jest.fn(),
  };
  const moderation = history as unknown as CommunityModerationRepository;
  const screening = new CommunityScreeningService(
    moderation,
    audit as unknown as AuditService,
    outbox as unknown as OutboxService,
  );
  const interest = {
    record: jest.fn(),
    recordPost: jest.fn(),
    forgetPost: jest.fn(),
  } as unknown as MarketInterestService;
  const service = new CommunityService(
    prisma as unknown as PrismaService,
    posts,
    access,
    presenter,
    people,
    photos as unknown as CommunityPhotoService,
    videos,
    screening,
    interest,
    {} as CommunityFeedService,
    { publishIfVisible: jest.fn() } as unknown as CommunityPublishService,
  );
  const comments = new CommunityCommentService(
    prisma as unknown as PrismaService,
    posts,
    access,
    presenter,
    people,
    outbox as unknown as OutboxService,
    moderation,
    screening,
    interest,
  );
  return { service, comments, history, outbox, repo, photos, audit, users, tx };
}

describe('CommunityService', () => {
  it('trả 404 trước khi chạm ảnh, bình luận, lượt thích hay báo cáo nếu bài không thấy được', async () => {
    const { service, comments, repo, photos, tx } = setup();
    repo.findVisible.mockResolvedValue(null);
    await expect(service.media(user, id, 'photo')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(comments.list(user, id, { limit: 20 })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.setLike(user, id, true)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(service.report(user, id, { reason: 'Báo cáo' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(repo.findVisible).toHaveBeenCalledWith(id, user.id, 'write', tx);
    expect(photos.read).not.toHaveBeenCalled();
    expect(repo.listComments).not.toHaveBeenCalled();
    expect(repo.setLike).not.toHaveBeenCalled();
    expect(repo.createReport).not.toHaveBeenCalled();
  });

  it('khóa người dùng trong cùng tx trước khi đếm, từ chối bài thứ sáu', async () => {
    const { service, repo, audit, tx } = setup();
    repo.countRecentPosts.mockResolvedValue(5);
    await expect(
      service.createPost(user, { topic: 'TIP', body: 'Một mẹo hay về căn nhà' }),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(repo.lockUser).toHaveBeenCalledWith(user.id, tx);
    expect(repo.countRecentPosts).toHaveBeenCalledWith(user.id, expect.any(Date), tx);
    expect(repo.lockUser.mock.invocationCallOrder[0]).toBeLessThan(
      repo.countRecentPosts.mock.invocationCallOrder[0],
    );
    expect(repo.createPost).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('ghi bản gốc và audit cùng tx nhưng trả bản đã che', async () => {
    const { service, repo, audit, users, tx } = setup();
    const body = 'Hỏi thêm tại 0912 345 678';
    repo.countRecentPosts.mockResolvedValue(0);
    repo.createPost.mockResolvedValue({
      id,
      topic: 'QUESTION',
      title: null,
      body,
      authorId: user.id,
      authorRole: user.role,
      serviceDomain: null,
      photoKeys: [],
      hiddenAt: null,
      createdAt: new Date(),
    });
    users.people.mockResolvedValue(
      new Map([
        [
          user.id,
          { name: 'Khang N.', publicId: 'profile-id', avatarPath: null, isTechnician: false },
        ],
      ]),
    );
    const result = await service.createPost(user, { topic: 'QUESTION', body });
    expect(repo.createPost).toHaveBeenCalledWith(
      expect.objectContaining({ body, authorRole: 'CUSTOMER' }),
      tx,
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'community.post_created', entityId: id }),
      tx,
    );
    expect(result.body).not.toContain('0912');
    expect(result.author).toEqual({
      name: 'Khang N.',
      publicId: 'profile-id',
      avatarPath: null,
      isTechnician: false,
    });
  });

  it('trả mã báo cáo trùng từ số dòng chèn trong tx', async () => {
    const { service, repo, tx } = setup();
    repo.findVisible.mockResolvedValue({ id });
    repo.createReport.mockResolvedValue({ count: 0 });
    await expect(service.report(user, id, { reason: 'Báo cáo' })).rejects.toMatchObject({
      code: 'COMMUNITY_REPORT_EXISTS',
    });
    expect(repo.createReport).toHaveBeenCalledWith(id, user.id, 'Báo cáo', tx);
  });
});
