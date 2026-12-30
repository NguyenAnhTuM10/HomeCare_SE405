/**
 * Repository của bảng tin "Dành cho bạn" (docs/specs/community.md mục 6): ứng viên và những gì người xem từng làm trong
 * Cộng đồng. Ứng viên đi qua cùng bộ lọc hiển thị với bảng tin thường nên bài ẩn hay chờ duyệt không lọt ra.
 */
import { Injectable } from '@nestjs/common';
import type { CommunityPostsQuery } from '@homecare/shared';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';
import { shownComment, visibleTo } from './community.repository';

const NEWEST = 200;
const PER_CIRCLE = 60;
const RECENT_ACTIONS = 200;
const light = {
  id: true,
  authorId: true,
  topic: true,
  title: true,
  body: true,
  productId: true,
  listingId: true,
  category: true,
  createdAt: true,
  _count: { select: { likes: true, comments: { where: shownComment } } },
} satisfies Prisma.CommunityPostSelect;
const newestFirst = [
  { createdAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.CommunityPostOrderByWithRelationInput[];

@Injectable()
export class CommunityFeedRepository {
  constructor(private readonly db: PrismaService) {}

  /** Bài mới nhất của mọi người, thêm bài của người mình theo dõi để không sót khi bảng tin đông. */
  async candidates(
    viewerId: string,
    { kind, topic, category }: Pick<CommunityPostsQuery, 'kind' | 'topic' | 'category'>,
    followingIds: string[],
    hiddenIds: string[],
  ) {
    const where: Prisma.CommunityPostWhereInput = {
      AND: [
        visibleTo(viewerId),
        { id: { notIn: hiddenIds } },
        // Bài cũ chưa có loại hàng thì lấy về để service đoán lúc đọc rồi lọc.
        category ? { OR: [{ category }, { category: null }] } : {},
      ],
      topic,
      videoId: kind === 'VIDEO' ? { not: null } : kind === 'POST' ? null : undefined,
    };
    const [newest, circle] = await Promise.all([
      this.db.communityPost.findMany({ where, select: light, orderBy: newestFirst, take: NEWEST }),
      this.db.communityPost.findMany({
        where: { ...where, authorId: { in: followingIds } },
        select: light,
        orderBy: newestFirst,
        take: PER_CIRCLE,
      }),
    ]);
    return [...new Map([...newest, ...circle].map((row) => [row.id, row])).values()];
  }

  /** Thích và bình luận gần đây của người xem, để biết họ hay tương tác với ai và loại bài nào. */
  async actions(userId: string) {
    const select = { post: { select: { id: true, authorId: true, topic: true } } };
    const latest = { orderBy: { createdAt: 'desc' }, take: RECENT_ACTIONS } as const;
    const [likes, comments] = await Promise.all([
      this.db.communityLike.findMany({ where: { userId }, select, ...latest }),
      this.db.communityComment.findMany({
        where: { authorId: userId, deletedAt: null },
        select,
        ...latest,
      }),
    ]);
    return [...likes, ...comments].map(({ post }) => post);
  }

  async seenAmong(viewerId: string, postIds: string[]) {
    const rows = await this.db.communityView.findMany({
      where: { viewerId, postId: { in: postIds } },
      select: { postId: true },
      distinct: ['postId'],
    });
    return new Set(rows.map(({ postId }) => postId));
  }

  /** Phần trăm đã xem của từng người trên mỗi bài video (lấy lần xem kỹ nhất), để tính bài nào giữ được người xem. */
  async watchedOf(postIds: string[]) {
    const rows = await this.db.communityView.groupBy({
      by: ['postId', 'viewerId'],
      where: { postId: { in: postIds }, watchedPercent: { not: null } },
      _max: { watchedPercent: true },
    });
    const watched = new Map<string, number[]>();
    for (const { postId, _max } of rows)
      watched.set(postId, [...(watched.get(postId) ?? []), _max.watchedPercent!]);
    return watched;
  }

  /** Mỗi bài được bao nhiêu người trong danh sách này thích. */
  async likesBy(userIds: string[], postIds: string[]) {
    if (!userIds.length) return new Map<string, number>();
    const rows = await this.db.communityLike.groupBy({
      by: ['postId'],
      where: { userId: { in: userIds }, postId: { in: postIds } },
      _count: true,
    });
    return new Map(rows.map(({ postId, _count }) => [postId, _count]));
  }

  async authorsOf(postIds: string[]) {
    const rows = await this.db.communityPost.findMany({
      where: { id: { in: postIds } },
      select: { authorId: true },
    });
    return rows.map(({ authorId }) => authorId);
  }
}
