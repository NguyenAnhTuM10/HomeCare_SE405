/** Kiểm quyền dùng chung cho bài viết, bình luận và kiểm duyệt: không thấy được bài thì mọi thao tác đều 404. */
import { Injectable } from '@nestjs/common';
import type { ItemRef } from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../identity';
import { MarketItemService } from '../../market';
import type { ModerationTarget } from '../repository/community-moderation.repository';
import { CommunityRepository } from '../repository/community.repository';

export const missingPost = () => AppException.notFound('Không tìm thấy bài viết');

@Injectable()
export class CommunityAccessService {
  constructor(
    private readonly posts: CommunityRepository,
    private readonly market: MarketItemService,
    private readonly audit: AuditService,
  ) {}

  /** `write` khóa luôn hàng bài viết, để bài không bị ẩn hay xóa giữa lúc kiểm quyền và ghi. */
  async requireVisible(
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

  async assertItem(user: AuthenticatedUser, item?: ItemRef) {
    if (!item) return;
    const [card] = await this.market.cards([item], user.id);
    if (!card || card.availability === 'UNAVAILABLE')
      throw AppException.conflict('ITEM_UNAVAILABLE', 'Món này không còn hiển thị');
    return card;
  }

  recordPost(user: AuthenticatedUser, id: string, action: string, tx: DbClient) {
    return this.record('POST', user, id, action, tx);
  }

  record(
    target: ModerationTarget,
    user: AuthenticatedUser,
    id: string,
    action: string,
    tx: DbClient,
    metadata?: { reason: string },
  ) {
    const entity = target === 'POST' ? 'post' : 'comment';
    return this.audit.record(
      {
        action: `community.${entity}_${action}`,
        entityType: `community_${entity}`,
        entityId: id,
        actorId: user.id,
        actorRole: user.role,
        metadata,
      },
      tx,
    );
  }
}
