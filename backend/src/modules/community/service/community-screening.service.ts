/**
 * Service sàng lọc (docs/specs/community.md mục 5): quyết định nội dung mới có phải chờ duyệt không, tự tạm ẩn khi đủ
 * báo cáo, và báo kết quả cho tác giả. Bài viết và bình luận cùng gọi tới đây nên chỉ có một bộ luật.
 */
import { Injectable } from '@nestjs/common';
import {
  COMMUNITY_MODERATED_EVENT,
  type CommunityModeratedEvent,
  type ContentFlag,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { OutboxService } from '../../../common/outbox/outbox.service';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { hourBefore } from '../domain/community-policy';
import {
  holdReason,
  REPORTED_REASON,
  shouldHold,
  STRIKE_WINDOW_MS,
  withHistory,
  type Reviewed,
} from '../domain/moderation-policy';
import {
  CommunityModerationRepository,
  type ModerationTarget,
} from '../repository/community-moderation.repository';

export type ModeratedRow = Reviewed & { id: string; postId: string; authorId: string };

@Injectable()
export class CommunityScreeningService {
  constructor(
    private readonly moderation: CommunityModerationRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  /** Các cột kiểm duyệt của nội dung sắp tạo. Gọi khi đã khóa người viết để đếm lặp lại không bị lọt. */
  async screen(
    target: ModerationTarget,
    {
      authorId,
      body,
      flags,
      now,
    }: { authorId: string; body: string; flags: ContentFlag[]; now: Date },
    tx: DbClient,
  ) {
    const all = withHistory(flags, {
      strikes: await this.moderation.countStrikes(
        authorId,
        new Date(now.getTime() - STRIKE_WINDOW_MS),
        tx,
      ),
      sameBody: await this.moderation.countSameBody(target, authorId, body, hourBefore(now), tx),
      bodyLength: body.length,
    });
    // `hiddenAt` trùng `createdAt` nghĩa là bị giữ ngay từ lúc gửi, chưa ai khác từng thấy.
    return all.length
      ? { flags: all, hiddenAt: now, hiddenReason: holdReason(all) }
      : { flags: all };
  }

  /** Gọi sau khi ghi một báo cáo, trong cùng transaction đang khóa bài. */
  async holdIfReported(target: ModerationTarget, row: ModeratedRow, tx: DbClient) {
    const count = await this.moderation.countOpenReports(target, row.id, tx);
    if (!shouldHold(row, count)) return;
    await this.moderation.hold(target, row.id, REPORTED_REASON, new Date(), tx);
    const entity = target === 'POST' ? 'post' : 'comment';
    await this.audit.record(
      {
        action: `community.${entity}_auto_held`,
        entityType: `community_${entity}`,
        entityId: row.id,
        metadata: { openReports: count },
      },
      tx,
    );
    await this.tellAuthor(target, row, 'HELD', REPORTED_REASON, tx);
  }

  async tellAuthor(
    target: ModerationTarget,
    { id, postId, authorId }: Pick<ModeratedRow, 'id' | 'postId' | 'authorId'>,
    outcome: CommunityModeratedEvent['outcome'],
    reason: string,
    tx: DbClient,
  ) {
    await this.outbox.enqueue(tx, {
      type: COMMUNITY_MODERATED_EVENT,
      aggregateType: target === 'POST' ? 'community_post' : 'community_comment',
      aggregateId: id,
      payload: {
        userId: authorId,
        postId,
        target,
        outcome,
        reason,
      } satisfies CommunityModeratedEvent,
    });
  }
}
