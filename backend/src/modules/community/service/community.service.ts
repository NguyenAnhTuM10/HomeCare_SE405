/**
 * Layer service Cộng đồng (spec §2–3): điều phối quyền xem, ghi, giới hạn giờ và audit.
 * Controller gọi các use case ở đây; repository và kho ảnh không được gọi trực tiếp từ route.
 */
import { Injectable } from '@nestjs/common';
import {
  COMMUNITY_COMMENTS_PER_HOUR,
  COMMUNITY_POSTS_PER_HOUR,
  type AdminCommunityPage,
  type AdminCommunityQuery,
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
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { CommunityPost as PostRow } from '../../../generated/prisma/client';
import { UserDirectoryService, type AuthenticatedUser } from '../../identity';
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
    private readonly people: UserDirectoryService,
    private readonly photos: CommunityPhotoService,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthenticatedUser, query: CommunityPostsQuery) {
    const rows = await this.posts.listPosts(user.id, query, positionOf(query.cursor));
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
    const { photoKeys = [], ...data } = input;
    await this.photos.assertUploaded(user.id, photoKeys);
    const row = await this.prisma.$transaction(async (tx) => {
      // Đếm cả bài đã xóa, và lấy mốc giờ sau khi lấy khóa để chặn các yêu cầu đồng thời.
      await this.posts.lockUser(user.id, tx);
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
          photoKeys,
          authorId: user.id,
          authorRole: user.role,
          createdAt: now,
        },
        tx,
      );
      await this.record(user, created.id, 'created', tx);
      return created;
    });
    const names = await this.names([row]);
    return { ...postFields(row, names), isMine: true, likedByMe: false };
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
    const names = await this.names(page);
    return { items: page.map((row) => commentFields(row, user.id, names)), nextCursor };
  }

  async createComment(user: AuthenticatedUser, id: string, input: CreateCommunityCommentInput) {
    const row = await this.prisma.$transaction(async (tx) => {
      await this.posts.lockUser(user.id, tx);
      await this.requireVisible(user, id, 'write', tx);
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
      return this.posts.createComment(
        {
          postId: id,
          authorId: user.id,
          authorRole: user.role,
          body: input.body,
          createdAt: now,
        },
        tx,
      );
    });
    return commentFields(row, user.id, await this.names([row]));
  }

  async deleteComment(user: AuthenticatedUser, id: string, commentId: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.requireVisible(user, id, 'write', tx);
      const { count } = await this.posts.deleteComment(id, commentId, user.id, new Date(), tx);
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
    const names = await this.names(rows);
    return {
      items: rows.map((row) => ({
        ...postFields(row, names, row._count),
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

  private names(rows: readonly { authorId: string }[]) {
    return this.people.usersByIds([...new Set(rows.map(({ authorId }) => authorId))]);
  }

  private async presentPosts(userId: string, rows: PostRow[]): Promise<CommunityPost[]> {
    if (!rows.length) return [];
    const [names, stats] = await Promise.all([
      this.names(rows),
      this.posts.postStats(
        rows.map(({ id }) => id),
        userId,
      ),
    ]);
    return rows.map((row) => ({
      ...postFields(row, names, stats.counts.get(row.id)),
      likedByMe: stats.liked.has(row.id),
      isMine: row.authorId === userId,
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
