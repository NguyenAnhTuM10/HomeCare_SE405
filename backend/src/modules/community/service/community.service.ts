/**
 * Layer service Cộng đồng (spec §2–3): điều phối quyền xem, ghi, giới hạn giờ và audit.
 * Controller gọi các use case ở đây; repository và kho ảnh không được gọi trực tiếp từ route.
 */
import { Injectable } from '@nestjs/common';
import {
  COMMUNITY_COMMENTED_EVENT,
  COMMUNITY_COMMENTS_PER_HOUR,
  itemRefKey,
  type ItemRef,
  type MarketItemCard,
  COMMUNITY_POSTS_PER_HOUR,
  type AdminCommunityPage,
  type AdminCommunityQuery,
  type CommunityCommentedEvent,
  type CommunityComment,
  type CommunityCommentsQuery,
  type CommunityPost,
  type CommunityPostsQuery,
  type CreateCommunityCommentInput,
  type CreateCommunityPostInput,
  type ModerateCommunityPostInput,
  type ReportCommunityPostInput,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type {
  CommunityPost as PostRow,
  CommunityVideo as VideoRow,
} from '../../../generated/prisma/client';
import type { AuthenticatedUser } from '../../identity';
import { MarketItemService } from '../../market';
import { PeopleDirectoryService } from '../../people';
import { CommunityVideoService } from './community-video.service';
import { vietnamDay } from '../domain/video-policy';
import {
  decodeCursor,
  encodeCursor,
  maskCommunityText,
  type Position,
} from '../domain/community-policy';
import { commentFields, postFields } from '../mapper/community.mapper';
import { CommunityRepository } from '../repository/community.repository';
import { CommunityPhotoService } from './community-photo.service';

const missingPost = () => AppException.notFound('Không tìm thấy bài viết');
const hourMs = 3_600_000;

type CommentRow = Awaited<ReturnType<CommunityRepository['createComment']>>;
type ItemColumns = Pick<PostRow, 'productId' | 'listingId'>;

function itemRefOf(row: ItemColumns): ItemRef | undefined {
  if (row.productId) return { kind: 'PRODUCT', id: row.productId };
  if (row.listingId) return { kind: 'LISTING', id: row.listingId };
}

const itemColumns = (item?: ItemRef): ItemColumns => ({
  productId: item?.kind === 'PRODUCT' ? item.id : null,
  listingId: item?.kind === 'LISTING' ? item.id : null,
});

function positionOf(cursor: string | undefined) {
  if (!cursor) return null;
  const position = decodeCursor(cursor);
  if (!position)
    throw new AppException('VALIDATION_FAILED', 'Con trỏ phân trang không hợp lệ', 400);
  return position;
}

function pageOf<T extends Position>(rows: T[], limit: number) {
  const page = rows.slice(0, limit);
  return {
    page,
    nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null,
  };
}

@Injectable()
export class CommunityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly posts: CommunityRepository,
    private readonly people: PeopleDirectoryService,
    private readonly photos: CommunityPhotoService,
    private readonly audit: AuditService,
    private readonly market: MarketItemService,
    private readonly videos: CommunityVideoService,
    private readonly outbox: OutboxService,
  ) {}

  async list(user: AuthenticatedUser, query: CommunityPostsQuery) {
    const [author, following] = await Promise.all([
      query.author ? this.people.find(query.author) : undefined,
      query.feed === 'FOLLOWING' ? this.people.followingIds(user.id) : undefined,
    ]);
    const authorIds = query.author
      ? author && (!following || following.includes(author.userId))
        ? [author.userId]
        : []
      : following;
    const rows = await this.posts.listPosts(user.id, query, positionOf(query.cursor), authorIds);
    const { page, nextCursor } = pageOf(rows, query.limit);
    return { items: await this.presentPosts(user.id, page), nextCursor };
  }

  async detail(user: AuthenticatedUser, id: string) {
    const row = await this.requireVisible(user, id);
    const [post] = await this.presentPosts(user.id, [row]);
    return post;
  }

  async createPost(
    user: AuthenticatedUser,
    input: CreateCommunityPostInput,
  ): Promise<CommunityPost> {
    const { photoKeys = [], item, videoId, ...data } = input;
    await this.assertItem(user, item);
    await this.photos.assertUploaded(user.id, photoKeys);
    const row = await this.prisma.$transaction(async (tx) => {
      // Đếm cả bài đã xóa, và lấy mốc giờ sau khi lấy khóa để chặn các yêu cầu đồng thời.
      await this.posts.lockUser(user.id, tx);
      if (videoId) await this.videos.assertAttachable(user.id, videoId, tx);
      const now = new Date();
      const count = await this.posts.countRecentPosts(
        user.id,
        new Date(now.getTime() - hourMs),
        tx,
      );
      if (count >= COMMUNITY_POSTS_PER_HOUR)
        throw new AppException(
          'RATE_LIMITED',
          'Bạn đã đăng 5 bài trong một giờ. Vui lòng thử lại sau.',
          429,
        );
      const created = await this.posts.createPost(
        {
          ...data,
          topic: data.topic ?? 'TIP',
          photoKeys,
          videoId,
          ...itemColumns(item),
          authorId: user.id,
          authorRole: user.role,
          createdAt: now,
        },
        tx,
      );
      await this.record(user, created.id, 'created', tx);
      return created;
    });
    const [post] = await this.presentPosts(user.id, [row]);
    return post;
  }

  async deletePost(user: AuthenticatedUser, id: string) {
    await this.prisma.$transaction(async (tx) => {
      // Chủ bài xóa được cả bài đang bị ẩn; khóa hàng để không lẫn với lúc admin kiểm duyệt.
      await this.posts.lockPost(id, tx);
      await this.requireVisible(user, id, 'read', tx);
      const { count } = await this.posts.deletePost(id, user.id, new Date(), tx);
      if (!count) throw missingPost();
      await this.record(user, id, 'deleted', tx);
    });
  }

  async media(user: AuthenticatedUser, postId: string, photoId: string) {
    // Admin phải xem được ảnh của bài đã ẩn để quyết định hiện lại hay không.
    const row = await this.requireVisible(user, postId, user.role === 'ADMIN' ? 'admin' : 'read');
    return this.photos.read(row.photoKeys, photoId);
  }

  async comments(user: AuthenticatedUser, id: string, query: CommunityCommentsQuery) {
    // Đọc bài và bình luận trên cùng snapshot để trạng thái ẩn không đổi giữa hai truy vấn.
    const rows = await this.prisma.$transaction(
      async (tx) => {
        await this.requireVisible(user, id, 'read', tx);
        return this.posts.listComments(id, query.limit + 1, positionOf(query.cursor), tx);
      },
      { isolationLevel: 'RepeatableRead' },
    );
    const { page, nextCursor } = pageOf(rows, query.limit);
    return { items: await this.presentComments(user.id, page), nextCursor };
  }

  /** Bình luận, trả lời một bình luận, và chỉ cho nhau món đang bán. Báo cho người được trả lời và chủ bài. */
  async createComment(user: AuthenticatedUser, id: string, input: CreateCommunityCommentInput) {
    await this.assertItem(user, input.item);
    const row = await this.prisma.$transaction(async (tx) => {
      await this.posts.lockUser(user.id, tx);
      // Khóa hàng bài viết nên bình luận gốc không thể bị xóa giữa chừng.
      const post = await this.requireVisible(user, id, 'write', tx);
      const target = input.replyTo ? await this.posts.findComment(id, input.replyTo, tx) : null;
      if (input.replyTo && !target)
        throw AppException.notFound('Bình luận bạn trả lời không còn nữa');
      const now = new Date();
      const count = await this.posts.countRecentComments(
        user.id,
        new Date(now.getTime() - hourMs),
        tx,
      );
      if (count >= COMMUNITY_COMMENTS_PER_HOUR)
        throw new AppException(
          'RATE_LIMITED',
          'Bạn đã gửi 30 bình luận trong một giờ. Vui lòng thử lại sau.',
          429,
        );
      const created = await this.posts.createComment(
        {
          postId: id,
          authorId: user.id,
          authorRole: user.role,
          body: input.body ?? '',
          ...itemColumns(input.item),
          // Một tầng: trả lời một câu trả lời thì vẫn vào nhánh của bình luận gốc.
          parentId: target?.parentId ?? target?.id,
          replyToId: target?.parentId ? target.id : null,
          createdAt: now,
        },
        tx,
      );
      await this.notifyComment(user.id, post, created.id, target?.authorId ?? null, tx);
      return created;
    });
    const [comment] = await this.presentComments(user.id, [row]);
    return comment;
  }

  /** Mỗi người chỉ nhận một tin cho một bình luận, không báo cho chính người viết. */
  private async notifyComment(
    writerId: string,
    post: PostRow,
    commentId: string,
    repliedTo: string | null,
    tx: DbClient,
  ) {
    const repliedUserId = repliedTo === writerId ? null : repliedTo;
    const postAuthorId =
      post.authorId === writerId || post.authorId === repliedUserId ? null : post.authorId;
    if (!repliedUserId && !postAuthorId) return;
    const people = await this.people.people([writerId]);
    await this.outbox.enqueue(tx, {
      type: COMMUNITY_COMMENTED_EVENT,
      aggregateType: 'community_comment',
      aggregateId: commentId,
      payload: {
        postId: post.id,
        name: people.get(writerId)!.name,
        postAuthorId,
        repliedUserId,
      } satisfies CommunityCommentedEvent,
    });
  }

  async deleteComment(user: AuthenticatedUser, id: string, commentId: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.requireVisible(user, id, 'write', tx);
      const count = await this.posts.deleteComment(id, commentId, user.id, new Date(), tx);
      if (!count) throw AppException.notFound('Không tìm thấy bình luận');
    });
  }

  setLike(user: AuthenticatedUser, id: string, liked: boolean) {
    return this.prisma.$transaction(async (tx) => {
      await this.requireVisible(user, id, 'write', tx);
      return { liked, likeCount: await this.posts.setLike(id, user.id, liked, tx) };
    });
  }

  async report(user: AuthenticatedUser, id: string, { reason }: ReportCommunityPostInput) {
    await this.prisma.$transaction(async (tx) => {
      await this.requireVisible(user, id, 'write', tx);
      const { count } = await this.posts.createReport(id, user.id, reason, tx);
      if (!count)
        throw AppException.conflict('COMMUNITY_REPORT_EXISTS', 'Bạn đã báo cáo bài viết này');
    });
  }

  async listAdmin(query: AdminCommunityQuery): Promise<AdminCommunityPage> {
    const { rows, total } = await this.posts.listAdmin(query);
    const [names, items] = await Promise.all([this.names(rows), this.itemFields(rows, null)]);
    return {
      items: rows.map((row) => ({
        ...postFields(row, names, row._count, ...items(row), this.videoFields(row)),
        hiddenReason: row.hiddenReason === null ? null : maskCommunityText(row.hiddenReason),
        openReports: row.reports.map(({ reason, createdAt }) => ({
          reason: maskCommunityText(reason),
          createdAt: createdAt.toISOString(),
        })),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async moderate(
    user: AuthenticatedUser,
    id: string,
    { hidden, wasHidden, reason }: ModerateCommunityPostInput,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await this.posts.lockPost(id, tx);
      const row = await this.requireVisible(user, id, 'admin', tx);
      if ((row.hiddenAt !== null) !== wasHidden)
        throw AppException.conflict('CONFLICT', 'Bài vừa được admin khác xử lý. Hãy tải lại.');
      await this.posts.moderate(id, user.id, hidden, reason, new Date(), tx);
      const action = hidden ? 'hidden' : row.hiddenAt ? 'restored' : 'reports_dismissed';
      await this.record(user, id, action, tx, { reason });
    });
  }

  private async requireVisible(
    user: AuthenticatedUser,
    id: string,
    access: 'read' | 'write' | 'admin' = 'read',
    tx?: DbClient,
  ) {
    if (access === 'write' && tx) await this.posts.lockPost(id, tx);
    const row = await this.posts.findVisible(id, user.id, access, tx);
    if (!row) throw missingPost();
    return row;
  }

  async view(user: AuthenticatedUser, id: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.posts.lockPost(id, tx);
      const post = await this.requireVisible(user, id, 'read', tx);
      if (post.authorId === user.id || !post.videoId) return { viewCount: post.viewCount };
      const { count } = await tx.communityView.createMany({
        data: { postId: id, viewerId: user.id, day: vietnamDay(new Date()) },
        skipDuplicates: true,
      });
      if (!count) return { viewCount: post.viewCount };
      const updated = await tx.communityPost.update({
        where: { id },
        data: { viewCount: { increment: 1 } },
      });
      return { viewCount: updated.viewCount };
    });
  }

  private names(rows: readonly { authorId: string }[]) {
    return this.people.people(rows.map((row) => row.authorId));
  }

  private videoFields(row: PostRow & { video?: VideoRow | null }) {
    return row.video ? this.videos.present(row.video, row.hiddenAt ? undefined : row.id) : null;
  }

  private async assertItem(user: AuthenticatedUser, item?: ItemRef) {
    if (!item) return;
    const [card] = await this.market.cards([item], user.id);
    if (!card || card.availability === 'UNAVAILABLE')
      throw AppException.conflict('ITEM_UNAVAILABLE', 'Món này không còn hiển thị');
  }

  private async presentComments(userId: string, rows: CommentRow[]): Promise<CommunityComment[]> {
    const refs = rows.flatMap((row) => itemRefOf(row) ?? []);
    const [names, cards] = await Promise.all([
      this.names(rows.flatMap((row) => (row.replyTo ? [row, row.replyTo] : [row]))),
      refs.length ? this.market.cards(refs, userId) : [],
    ]);
    const byRef = new Map(cards.map((card) => [itemRefKey(card.ref), card]));
    return rows.map((row) => {
      const ref = itemRefOf(row);
      return commentFields(row, userId, names, ref ? (byRef.get(itemRefKey(ref)) ?? null) : null);
    });
  }

  private async itemFields(rows: PostRow[], viewerId: string | null) {
    const unique = new Map<string, ItemRef>();
    for (const row of rows) {
      const item = itemRefOf(row);
      if (item) unique.set(itemRefKey(item), item);
    }
    if (!unique.size) return (_row: PostRow): [null, false] => [null, false];
    const [found, creators] = await Promise.all([
      this.market.owned([...unique.values()], viewerId),
      this.people.creators(rows.filter((row) => itemRefOf(row)).map((row) => row.authorId)),
    ]);
    const byRef = new Map(found.map((entry) => [itemRefKey(entry.card.ref), entry]));
    return (row: PostRow): [MarketItemCard | null, boolean] => {
      const item = itemRefOf(row);
      const entry = item && byRef.get(itemRefKey(item));
      if (!entry) return [null, false];
      const { card, ownerId } = entry;
      // Liên kết có hoa hồng: người đăng là người làm nội dung và món là của người khác.
      return [card, creators.has(row.authorId) && !!ownerId && ownerId !== row.authorId];
    };
  }

  private async presentPosts(
    userId: string,
    rows: (PostRow & { video?: VideoRow | null })[],
  ): Promise<CommunityPost[]> {
    if (!rows.length) return [];
    const [names, stats, relations, items] = await Promise.all([
      this.names(rows),
      this.posts.postStats(
        rows.map(({ id }) => id),
        userId,
      ),
      this.people.relations(userId, [...new Set(rows.map((row) => row.authorId))]),
      this.itemFields(rows, userId),
    ]);
    return rows.map((row) => ({
      ...postFields(row, names, stats.counts.get(row.id), ...items(row), this.videoFields(row)),
      likedByMe: stats.liked.has(row.id),
      isMine: row.authorId === userId,
      relation: relations.get(row.authorId)!,
    }));
  }

  private record(
    user: AuthenticatedUser,
    id: string,
    action: string,
    tx: DbClient,
    metadata?: { reason: string },
  ) {
    return this.audit.record(
      {
        action: `community.post_${action}`,
        entityType: 'community_post',
        entityId: id,
        actorId: user.id,
        actorRole: user.role,
        metadata,
      },
      tx,
    );
  }
}
