/**
 * Service bình luận: trả lời một tầng, gắn món cho nhau xem, báo cáo, báo tin cho người được trả lời và chủ bài.
 * Nội dung đi qua cùng bộ lọc và hàng chờ duyệt với bài viết (docs/specs/community.md mục 5).
 */
import { Injectable } from '@nestjs/common';
import {
  COMMUNITY_COMMENTED_EVENT,
  COMMUNITY_COMMENTS_PER_HOUR,
  type CommunityCommentedEvent,
  type CommunityCommentsQuery,
  type CreateCommunityCommentInput,
  type ReportCommunityPostInput,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { itemColumns, refOf } from '../../../common/market/item-ref';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { assertContentAllowed } from '../../../common/text/content-check';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../identity';
import { MarketInterestService } from '../../market';
import { PeopleDirectoryService } from '../../people';
import { hourBefore, pageOf, positionOf } from '../domain/community-policy';
import { CommunityModerationRepository } from '../repository/community-moderation.repository';
import { CommunityRepository } from '../repository/community.repository';
import { CommunityAccessService } from './community-access.service';
import { CommunityPresenter } from './community-presenter.service';
import { CommunityScreeningService } from './community-screening.service';

@Injectable()
export class CommunityCommentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly posts: CommunityRepository,
    private readonly access: CommunityAccessService,
    private readonly presenter: CommunityPresenter,
    private readonly people: PeopleDirectoryService,
    private readonly outbox: OutboxService,
    private readonly moderation: CommunityModerationRepository,
    private readonly screening: CommunityScreeningService,
    private readonly interest: MarketInterestService,
  ) {}

  async list(user: AuthenticatedUser, postId: string, query: CommunityCommentsQuery) {
    // Đọc bài và bình luận trên cùng snapshot để trạng thái ẩn không đổi giữa hai truy vấn.
    const rows = await this.prisma.$transaction(
      async (tx) => {
        await this.access.requireVisible(user, postId, 'read', tx);
        return this.posts.listComments(
          postId,
          user.id,
          query.limit + 1,
          positionOf(query.cursor),
          tx,
        );
      },
      { isolationLevel: 'RepeatableRead' },
    );
    const { page, nextCursor } = pageOf(rows, query.limit);
    return { items: await this.presenter.presentComments(user.id, page), nextCursor };
  }

  async create(user: AuthenticatedUser, postId: string, input: CreateCommunityCommentInput) {
    const body = input.body ?? '';
    const flags = assertContentAllowed(body);
    await this.access.assertItem(user, input.item);
    // Đọc tên trước khi mở giao dịch: lần đọc này dùng kết nối riêng, đọc bên trong thì nhiều người bình luận
    // cùng lúc sẽ giữ hết kết nối rồi chờ nhau.
    const { name } = (await this.people.people([user.id])).get(user.id)!;
    const writer = { id: user.id, name };
    const { row, post } = await this.prisma.$transaction(async (tx) => {
      await this.posts.lockUser(user.id, tx);
      // Khóa hàng bài viết nên bình luận gốc không thể bị xóa giữa chừng.
      const post = await this.access.requireVisible(user, postId, 'write', tx);
      const target = input.replyTo ? await this.posts.findComment(postId, input.replyTo, tx) : null;
      if (input.replyTo && !target)
        throw AppException.notFound('Bình luận bạn trả lời không còn nữa');
      const now = new Date();
      const count = await this.posts.countRecentComments(user.id, hourBefore(now), tx);
      if (count >= COMMUNITY_COMMENTS_PER_HOUR)
        throw new AppException(
          'RATE_LIMITED',
          'Bạn đã gửi 30 bình luận trong một giờ. Vui lòng thử lại sau.',
          429,
        );
      const checked = { authorId: user.id, body, flags, now };
      const created = await this.posts.createComment(
        {
          postId,
          authorId: user.id,
          authorRole: user.role,
          body,
          ...(await this.screening.screen('COMMENT', checked, tx)),
          ...itemColumns(input.item),
          // Một tầng: trả lời một câu trả lời thì vẫn vào nhánh của bình luận gốc.
          parentId: target?.parentId ?? target?.id,
          replyToId: target?.parentId ? target.id : null,
          createdAt: now,
        },
        tx,
      );
      // Đang chờ duyệt thì chưa báo ai; admin duyệt xong mới báo.
      if (!created.hiddenAt)
        await this.announce(writer, post, created.id, target?.authorId ?? null, tx);
      return { row: created, post };
    });
    if (post.authorId !== user.id)
      await this.interest.recordPost(user.id, 'COMMENT', { ...post, item: refOf(post) });
    const [comment] = await this.presenter.presentComments(user.id, [row]);
    return comment;
  }

  async delete(user: AuthenticatedUser, postId: string, commentId: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.access.requireVisible(user, postId, 'write', tx);
      const count = await this.posts.deleteComment(postId, commentId, user.id, new Date(), tx);
      if (!count) throw AppException.notFound('Không tìm thấy bình luận');
    });
  }

  async report(
    user: AuthenticatedUser,
    postId: string,
    commentId: string,
    { reason }: ReportCommunityPostInput,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await this.access.requireVisible(user, postId, 'write', tx);
      const comment = await this.posts.findComment(postId, commentId, tx);
      if (!comment) throw AppException.notFound('Không tìm thấy bình luận');
      const { count } = await this.moderation.createCommentReport(commentId, user.id, reason, tx);
      if (!count)
        throw AppException.conflict(
          'COMMUNITY_COMMENT_REPORT_EXISTS',
          'Bạn đã báo cáo bình luận này',
        );
      await this.screening.holdIfReported('COMMENT', comment, tx);
    });
  }

  /** Mỗi người chỉ nhận một tin cho một bình luận, không báo cho chính người viết. */
  async announce(
    writer: { id: string; name: string },
    post: { id: string; authorId: string },
    commentId: string,
    repliedTo: string | null,
    tx: DbClient,
  ) {
    const repliedUserId = repliedTo === writer.id ? null : repliedTo;
    const postAuthorId =
      post.authorId === writer.id || post.authorId === repliedUserId ? null : post.authorId;
    if (!repliedUserId && !postAuthorId) return;
    await this.outbox.enqueue(tx, {
      type: COMMUNITY_COMMENTED_EVENT,
      aggregateType: 'community_comment',
      aggregateId: commentId,
      payload: {
        postId: post.id,
        name: writer.name,
        postAuthorId,
        repliedUserId,
      } satisfies CommunityCommentedEvent,
    });
  }
}
