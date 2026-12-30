/** Service kiểm duyệt của admin: hàng chờ duyệt, nội dung bị báo cáo; duyệt, ẩn, hiện lại hoặc bác báo cáo. */
import { Injectable } from '@nestjs/common';
import type {
  AdminCommunityCommentPage,
  AdminCommunityPage,
  AdminCommunityQuery,
  ModerateCommunityPostInput,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../identity';
import { PeopleDirectoryService } from '../../people';
import { moderationState } from '../domain/moderation-policy';
import {
  CommunityModerationRepository,
  type ModerationTarget,
} from '../repository/community-moderation.repository';
import { CommunityRepository } from '../repository/community.repository';
import { CommunityAccessService } from './community-access.service';
import { CommunityCommentService } from './community-comment.service';
import { CommunityPresenter } from './community-presenter.service';
import { CommunityPublishService } from './community-publish.service';
import { CommunityScreeningService, type ModeratedRow } from './community-screening.service';

const missingComment = () => AppException.notFound('Không tìm thấy bình luận');

@Injectable()
export class CommunityModerationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly posts: CommunityRepository,
    private readonly moderation: CommunityModerationRepository,
    private readonly access: CommunityAccessService,
    private readonly presenter: CommunityPresenter,
    private readonly screening: CommunityScreeningService,
    private readonly comments: CommunityCommentService,
    private readonly people: PeopleDirectoryService,
    private readonly publisher: CommunityPublishService,
  ) {}

  async list(query: AdminCommunityQuery): Promise<AdminCommunityPage> {
    const { rows, total } = await this.posts.listAdmin(query);
    const items = await this.presenter.presentAdminPosts(rows);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async listComments(query: AdminCommunityQuery): Promise<AdminCommunityCommentPage> {
    const { rows, total } = await this.moderation.listComments(query);
    const items = await this.presenter.presentAdminComments(rows);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async moderate(user: AuthenticatedUser, id: string, input: ModerateCommunityPostInput) {
    await this.prisma.$transaction(async (tx) => {
      await this.posts.lockPost(id, tx);
      const row = await this.access.requireVisible(user, id, 'admin', tx);
      await this.decide(user, 'POST', { ...row, postId: id }, input, tx);
      // Duyệt bài đang chờ thì giờ mới có người thấy. Bài từng công khai rồi được hiện lại thì không phát nữa.
      if (!input.hidden) await this.publisher.publishIfVisible(id, tx);
    });
  }

  async moderateComment(user: AuthenticatedUser, id: string, input: ModerateCommunityPostInput) {
    // Đọc tên người viết trước khi mở giao dịch, vì lần đọc này dùng kết nối riêng.
    const found = await this.moderation.findComment(id);
    if (!found) throw missingComment();
    const { name } = (await this.people.people([found.authorId])).get(found.authorId)!;
    await this.prisma.$transaction(async (tx) => {
      // Khóa bài trước rồi mới đọc lại, cùng thứ tự với lúc bình luận, xóa và báo cáo.
      await this.posts.lockPost(found.postId, tx);
      const row = await this.moderation.findComment(id, tx);
      if (!row) throw missingComment();
      const firstShown = !input.hidden && row.hiddenAt?.getTime() === row.createdAt.getTime();
      await this.decide(user, 'COMMENT', row, input, tx);
      // Bình luận bị giữ từ lúc gửi giờ mới có người thấy, nên bây giờ mới báo cho người được trả lời và chủ bài.
      if (!firstShown) return;
      const post = await this.access.requireVisible(user, row.postId, 'admin', tx);
      const repliedTo = row.replyTo?.authorId ?? row.parent?.authorId ?? null;
      if (!post.hiddenAt)
        await this.comments.announce({ id: row.authorId, name }, post, id, repliedTo, tx);
    });
  }

  private async decide(
    user: AuthenticatedUser,
    target: ModerationTarget,
    row: ModeratedRow,
    { hidden, wasHidden, wasPending, reason }: ModerateCommunityPostInput,
    tx: DbClient,
  ) {
    const state = moderationState(row);
    // Màn hình của admin đã cũ thì từ chối, để không mở lại thứ admin khác vừa quyết ẩn.
    if (
      (state !== 'VISIBLE') !== wasHidden ||
      (wasPending !== undefined && (state === 'PENDING') !== wasPending)
    )
      throw AppException.conflict('CONFLICT', 'Nội dung vừa được admin khác xử lý. Hãy tải lại.');
    const decision = { adminId: user.id, hidden, reason, now: new Date() };
    await this.moderation.decide(target, row.id, decision, tx);
    const action = {
      VISIBLE: hidden ? 'hidden' : 'reports_dismissed',
      PENDING: hidden ? 'rejected' : 'approved',
      HIDDEN: hidden ? 'hidden' : 'restored',
    }[state];
    await this.access.record(target, user, row.id, action, tx, { reason });
    // Bác báo cáo một bài đang hiện thì tác giả không cần biết là từng bị báo cáo.
    if (hidden || state !== 'VISIBLE')
      await this.screening.tellAuthor(target, row, hidden ? 'REMOVED' : 'APPROVED', reason, tx);
  }
}
