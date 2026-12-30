/**
 * Repository kiểm duyệt (docs/specs/community.md mục 5): lịch sử của người viết, báo cáo, giữ lại và quyết định.
 * Hàm nhận `target` để bài viết và bình luận đi cùng một luật. Service khóa hàng bài viết trước khi gọi.
 */
import { Injectable } from '@nestjs/common';
import type { AdminCommunityQuery, CommunityModeratedEvent } from '@homecare/shared';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';

export type ModerationTarget = CommunityModeratedEvent['target'];

const openReports = {
  where: { resolvedAt: null },
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  select: { reason: true, createdAt: true },
} satisfies Prisma.CommunityCommentReportFindManyArgs;
const forAdmin = {
  post: { select: { id: true, title: true, body: true } },
  reports: openReports,
} satisfies Prisma.CommunityCommentInclude;
const withThread = {
  parent: { select: { authorId: true } },
  replyTo: { select: { authorId: true } },
} satisfies Prisma.CommunityCommentInclude;

export type AdminCommentRow = Prisma.CommunityCommentGetPayload<{ include: typeof forAdmin }>;

@Injectable()
export class CommunityModerationRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Số nội dung bị admin ẩn gần đây, tính cả thứ tác giả đã tự xóa sau đó. */
  async countStrikes(authorId: string, since: Date, tx: DbClient) {
    const where = { authorId, hiddenBy: { not: null }, hiddenAt: { gte: since } };
    const posts = await tx.communityPost.count({ where });
    return posts + (await tx.communityComment.count({ where }));
  }

  countSameBody(
    target: ModerationTarget,
    authorId: string,
    body: string,
    since: Date,
    tx: DbClient,
  ) {
    const where = { authorId, body, createdAt: { gte: since } };
    return target === 'POST'
      ? tx.communityPost.count({ where })
      : tx.communityComment.count({ where });
  }

  createCommentReport(commentId: string, reporterId: string, reason: string, tx: DbClient) {
    return tx.communityCommentReport.createMany({
      data: { commentId, reporterId, reason },
      skipDuplicates: true,
    });
  }

  countOpenReports(target: ModerationTarget, id: string, tx: DbClient) {
    return target === 'POST'
      ? tx.communityReport.count({ where: { postId: id, resolvedAt: null } })
      : tx.communityCommentReport.count({ where: { commentId: id, resolvedAt: null } });
  }

  /** Giữ lại chờ duyệt: `hiddenBy` để trống. */
  async hold(target: ModerationTarget, id: string, reason: string, now: Date, tx: DbClient) {
    const change = { where: { id }, data: { hiddenAt: now, hiddenBy: null, hiddenReason: reason } };
    if (target === 'POST') await tx.communityPost.update(change);
    else await tx.communityComment.update(change);
  }

  /** Ghi quyết định của admin và đóng mọi báo cáo đang mở của nội dung đó. */
  async decide(
    target: ModerationTarget,
    id: string,
    {
      adminId,
      hidden,
      reason,
      now,
    }: { adminId: string; hidden: boolean; reason: string; now: Date },
    tx: DbClient,
  ) {
    const change = {
      where: { id },
      data: {
        hiddenAt: hidden ? now : null,
        hiddenBy: hidden ? adminId : null,
        hiddenReason: hidden ? reason : null,
        reviewedAt: now,
      },
    };
    const resolved = { resolvedAt: now, resolvedBy: adminId };
    if (target === 'POST') {
      await tx.communityPost.update(change);
      await tx.communityReport.updateMany({
        where: { postId: id, resolvedAt: null },
        data: resolved,
      });
    } else {
      await tx.communityComment.update(change);
      await tx.communityCommentReport.updateMany({
        where: { commentId: id, resolvedAt: null },
        data: resolved,
      });
    }
  }

  /** Bình luận chưa xóa của bài chưa xóa, kèm người đang được trả lời để báo tin khi duyệt. */
  findComment(id: string, tx: DbClient = this.prisma) {
    return tx.communityComment.findFirst({
      where: { id, deletedAt: null, post: { deletedAt: null } },
      include: withThread,
    });
  }

  async listComments(query: AdminCommunityQuery) {
    const where: Prisma.CommunityCommentWhereInput = {
      deletedAt: null,
      post: { deletedAt: null },
      ...adminFilter(query.filter),
    };
    const [rows, total] = await Promise.all([
      this.prisma.communityComment.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: forAdmin,
      }),
      this.prisma.communityComment.count({ where }),
    ]);
    return { rows, total };
  }
}

/** Điều kiện của từng mục trong trang admin, dùng chung cho bài viết và bình luận. */
export function adminFilter(filter: AdminCommunityQuery['filter']) {
  return {
    PENDING: { hiddenAt: { not: null }, hiddenBy: null },
    REPORTED: { reports: { some: { resolvedAt: null } } },
    HIDDEN: { hiddenAt: { not: null }, hiddenBy: { not: null } },
    ALL: {},
  }[filter];
}
