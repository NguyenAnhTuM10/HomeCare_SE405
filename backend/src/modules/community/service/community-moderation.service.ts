/** Service kiểm duyệt của admin: xem bài bị báo cáo, ẩn, hiện lại hoặc bỏ qua báo cáo. */
import { Injectable } from '@nestjs/common';
import type {
  AdminCommunityPage,
  AdminCommunityQuery,
  ModerateCommunityPostInput,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../identity';
import { CommunityRepository } from '../repository/community.repository';
import { CommunityAccessService } from './community-access.service';
import { CommunityPresenter } from './community-presenter.service';

@Injectable()
export class CommunityModerationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly posts: CommunityRepository,
    private readonly access: CommunityAccessService,
    private readonly presenter: CommunityPresenter,
  ) {}

  async list(query: AdminCommunityQuery): Promise<AdminCommunityPage> {
    const { rows, total } = await this.posts.listAdmin(query);
    const items = await this.presenter.presentAdminPosts(rows);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async moderate(
    user: AuthenticatedUser,
    id: string,
    { hidden, wasHidden, reason }: ModerateCommunityPostInput,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await this.posts.lockPost(id, tx);
      const row = await this.access.requireVisible(user, id, 'admin', tx);
      if ((row.hiddenAt !== null) !== wasHidden)
        throw AppException.conflict('CONFLICT', 'Bài vừa được admin khác xử lý. Hãy tải lại.');
      await this.posts.moderate(id, user.id, hidden, reason, new Date(), tx);
      const action = hidden ? 'hidden' : row.hiddenAt ? 'restored' : 'reports_dismissed';
      await this.access.recordPost(user, id, action, tx, { reason });
    });
  }
}
