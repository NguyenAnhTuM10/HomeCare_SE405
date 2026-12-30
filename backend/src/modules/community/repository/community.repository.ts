/**
 * Layer repository Cộng đồng (spec §2–3): đọc theo quyền nhìn thấy, phân trang và ghi trong tx.
 * Service truyền cùng tx cho các thao tác cần tuần tự với ẩn hoặc xóa bài.
 */
import { Injectable } from '@nestjs/common';
import type { AdminCommunityQuery, CommunityPostsQuery, ItemRef } from '@homecare/shared';
import { itemColumns } from '../../../common/market/item-ref';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';
import type { Position } from '../domain/community-policy';
import { adminFilter } from './community-moderation.repository';

const postOrder = [
  { createdAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.CommunityPostOrderByWithRelationInput[];
/** Bình luận gốc bị ẩn thì cả nhánh trả lời ẩn theo. */
export const shownComment = {
  deletedAt: null,
  hiddenAt: null,
  OR: [{ parentId: null }, { parent: { hiddenAt: null } }],
} satisfies Prisma.CommunityCommentWhereInput;
const counts = {
  select: { likes: true, comments: { where: shownComment } },
} satisfies Prisma.CommunityPostCountOutputTypeDefaultArgs;

const publiclyReady = {
  OR: [{ videoId: null }, { video: { status: 'READY' } }],
} satisfies Prisma.CommunityPostWhereInput;

const withReplyTo = {
  replyTo: { select: { authorId: true } },
} satisfies Prisma.CommunityCommentInclude;

const withVideo = { video: true } satisfies Prisma.CommunityPostInclude;
const forAdmin = {
  ...withVideo,
  _count: counts,
  reports: {
    where: { resolvedAt: null },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { reason: true, createdAt: true },
  },
} satisfies Prisma.CommunityPostInclude;

export type PostRow = Prisma.CommunityPostGetPayload<{ include: typeof withVideo }>;
export type AdminPostRow = Prisma.CommunityPostGetPayload<{ include: typeof forAdmin }>;
export type CommentRow = Prisma.CommunityCommentGetPayload<{ include: typeof withReplyTo }>;

export function visibleTo(viewerId: string) {
  return { OR: [{ hiddenAt: null, ...publiclyReady }, { authorId: viewerId }], deletedAt: null };
}

/** Người viết vẫn thấy bình luận đang chờ duyệt hoặc đã bị ẩn của mình, người khác thì không. */
function commentsFor(viewerId: string): Prisma.CommunityCommentWhereInput[] {
  return [
    { OR: [{ hiddenAt: null }, { authorId: viewerId }] },
    {
      OR: [{ parentId: null }, { parent: { hiddenAt: null } }, { parent: { authorId: viewerId } }],
    },
  ];
}

function afterPosition(position: Position | null, direction: 'lt' | 'gt') {
  if (!position) return {};
  const { createdAt, id } = position;
  return {
    OR: [{ createdAt: { [direction]: createdAt } }, { createdAt, id: { [direction]: id } }],
  };
}

@Injectable()
export class CommunityRepository {
  constructor(private readonly prisma: PrismaService) {}

  async lockUser(userId: string, tx: DbClient) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'community:user:' + userId}, 0))`;
  }

  // Khóa cùng hàng cho ghi con và kiểm duyệt để bài không bị ẩn giữa lúc kiểm quyền và ghi.
  async lockPost(id: string, tx: DbClient) {
    await tx.$queryRaw`SELECT id FROM community_posts WHERE id = ${id}::uuid AND deleted_at IS NULL FOR UPDATE`;
  }

  findVisible(
    id: string,
    viewerId: string,
    access: 'read' | 'write' | 'admin',
    tx: DbClient = this.prisma,
  ) {
    return tx.communityPost.findFirst({
      where: {
        id,
        ...(access === 'read'
          ? visibleTo(viewerId)
          : access === 'write'
            ? { deletedAt: null, hiddenAt: null, ...publiclyReady }
            : { deletedAt: null, ...publiclyReady }),
      },
      include: withVideo,
    });
  }

  visiblePosts(ids: string[], viewerId: string) {
    return this.prisma.communityPost.findMany({
      where: { id: { in: ids }, ...visibleTo(viewerId) },
    });
  }

  listByIds(ids: string[], viewerId: string) {
    return this.prisma.communityPost.findMany({
      where: { id: { in: ids }, ...visibleTo(viewerId) },
      include: withVideo,
    });
  }

  async authorStats(authorId: string, viewerId: string) {
    const where = { authorId, ...visibleTo(viewerId) };
    const [postCount, likeCount] = await Promise.all([
      this.prisma.communityPost.count({ where }),
      this.prisma.communityLike.count({ where: { post: where } }),
    ]);
    return { postCount, likeCount };
  }

  listPosts(
    userId: string,
    query: CommunityPostsQuery,
    position: Position | null,
    authorIds: string[] | undefined,
    tx: DbClient = this.prisma,
  ) {
    return tx.communityPost.findMany({
      where: {
        ...visibleTo(userId),
        topic: query.topic,
        category: query.category,
        authorId: authorIds ? { in: authorIds } : undefined,
        videoId: query.kind === 'VIDEO' ? { not: null } : query.kind === 'POST' ? null : undefined,
        AND: [afterPosition(position, 'lt')],
      },
      orderBy: postOrder,
      include: withVideo,
      take: query.limit + 1,
    });
  }

  // Đếm quan hệ đã lọc và lấy lượt thích của người xem bằng số truy vấn cố định.
  async postStats(ids: string[], userId: string | null, tx: DbClient = this.prisma) {
    const [rows, liked] = await Promise.all([
      tx.communityPost.findMany({
        where: { id: { in: ids } },
        select: { id: true, _count: counts },
      }),
      userId === null
        ? []
        : tx.communityLike.findMany({
            where: { postId: { in: ids }, userId },
            select: { postId: true },
          }),
    ]);
    return {
      counts: new Map(rows.map(({ id, _count }) => [id, _count])),
      liked: new Set(liked.map(({ postId }) => postId)),
    };
  }

  countRecentPosts(authorId: string, since: Date, tx: DbClient) {
    return tx.communityPost.count({ where: { authorId, createdAt: { gte: since } } });
  }

  postsWithItem(ref: ItemRef, ownerId: string) {
    return this.prisma.communityPost.findMany({
      where: {
        ...itemColumns(ref),
        authorId: { not: ownerId },
        hiddenAt: null,
        deletedAt: null,
        ...publiclyReady,
      },
      select: { id: true, authorId: true, title: true, body: true, videoId: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
  }

  /** Mỗi món người này đang gắn trong bài: có từ bài nào sớm nhất. */
  async firstPromotions(authorId: string) {
    const rows = await this.prisma.communityPost.groupBy({
      by: ['productId', 'listingId'],
      where: {
        authorId,
        hiddenAt: null,
        deletedAt: null,
        NOT: { productId: null, listingId: null },
        ...publiclyReady,
      },
      _min: { createdAt: true },
    });
    return rows.map(({ _min, ...item }) => ({ item, since: _min.createdAt! }));
  }

  countRecentComments(authorId: string, since: Date, tx: DbClient) {
    return tx.communityComment.count({ where: { authorId, createdAt: { gte: since } } });
  }

  createPost(data: Prisma.CommunityPostUncheckedCreateInput, tx: DbClient) {
    return tx.communityPost.create({ data, include: withVideo });
  }

  deletePost(id: string, authorId: string, now: Date, tx: DbClient) {
    return tx.communityPost.updateMany({
      where: { id, authorId, deletedAt: null },
      data: { deletedAt: now },
    });
  }

  listComments(
    postId: string,
    viewerId: string,
    take: number,
    position: Position | null,
    tx: DbClient = this.prisma,
  ) {
    return tx.communityComment.findMany({
      where: {
        postId,
        deletedAt: null,
        AND: [...commentsFor(viewerId), afterPosition(position, 'gt')],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take,
      include: withReplyTo,
    });
  }

  /** Bình luận còn hiện của đúng bài này, để người khác trả lời. */
  findComment(postId: string, id: string, tx: DbClient) {
    return tx.communityComment.findFirst({ where: { id, postId, ...shownComment } });
  }

  createComment(data: Prisma.CommunityCommentUncheckedCreateInput, tx: DbClient) {
    return tx.communityComment.create({ data, include: withReplyTo });
  }

  /** Xóa bình luận gốc thì cả nhánh trả lời ẩn theo. Trả về số bình luận vừa ẩn, 0 là không phải của mình. */
  async deleteComment(postId: string, id: string, authorId: string, now: Date, tx: DbClient) {
    const data = { deletedAt: now };
    const own = await tx.communityComment.updateMany({
      where: { postId, id, authorId, deletedAt: null },
      data,
    });
    if (!own.count) return 0;
    const replies = await tx.communityComment.updateMany({
      where: { postId, parentId: id, deletedAt: null },
      data,
    });
    return own.count + replies.count;
  }

  async setLike(postId: string, userId: string, liked: boolean, tx: DbClient) {
    const data = { postId, userId };
    if (liked) await tx.communityLike.createMany({ data, skipDuplicates: true });
    else await tx.communityLike.deleteMany({ where: data });
    return tx.communityLike.count({ where: { postId } });
  }

  /** Mỗi người một lượt mỗi ngày cho mỗi bài; trả số lượt mới, hoặc `null` khi hôm nay đã tính rồi. */
  async addView(postId: string, viewerId: string, day: Date, tx: DbClient) {
    const { count } = await tx.communityView.createMany({
      data: { postId, viewerId, day },
      skipDuplicates: true,
    });
    if (!count) return null;
    const post = await tx.communityPost.update({
      where: { id: postId },
      data: { viewCount: { increment: 1 } },
      select: { viewCount: true },
    });
    return post.viewCount;
  }

  /** Giữ phần trăm lớn nhất trong ngày; trả mức trước đó (null là chưa báo lần nào). Bài đã khóa nên không đua. */
  async saveWatched(postId: string, viewerId: string, day: Date, percent: number, tx: DbClient) {
    const where = { postId_viewerId_day: { postId, viewerId, day } };
    const row = await tx.communityView.findUnique({ where, select: { watchedPercent: true } });
    const previous = row?.watchedPercent ?? null;
    if (previous === null || percent > previous)
      await tx.communityView.update({ where, data: { watchedPercent: percent } });
    return previous;
  }

  /** Đã mở đọc một bài không phải video: chỉ để bảng tin biết là xem rồi, không tính vào lượt xem. */
  async markRead(postId: string, viewerId: string, day: Date, tx: DbClient) {
    await tx.communityView.createMany({ data: { postId, viewerId, day }, skipDuplicates: true });
  }

  createReport(postId: string, reporterId: string, reason: string, tx: DbClient) {
    return tx.communityReport.createMany({
      data: { postId, reporterId, reason },
      skipDuplicates: true,
    });
  }

  async listAdmin(query: AdminCommunityQuery, tx: DbClient = this.prisma) {
    const where: Prisma.CommunityPostWhereInput = {
      deletedAt: null,
      ...publiclyReady,
      ...adminFilter(query.filter),
    };
    const [rows, total] = await Promise.all([
      tx.communityPost.findMany({
        where,
        orderBy: postOrder,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: forAdmin,
      }),
      tx.communityPost.count({ where }),
    ]);
    return { rows, total };
  }
}
