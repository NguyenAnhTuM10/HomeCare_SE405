/**
 * Layer service (HC-63): bước ghi chung khi một khiếu nại được mở, dù khách mở (DisputeService) hay hệ thống tự mở
 * vì tiền mặt lệch (CashDisputeService). Việc duy nhất: ghi dispute + history + audit + Outbox `dispute.opened`.
 * Phải gọi trong `prisma.$transaction` của caller (CLAUDE.md quy tắc 5) để bốn thứ cùng commit hoặc cùng rollback.
 */
import { Injectable } from '@nestjs/common';
import { disputeOpenedSchema, type UserRole } from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { OutboxService } from '../../../common/outbox/outbox.service';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { Dispute } from '../../../generated/prisma/client';
import { DisputeRepository, type NewDispute } from '../repository/dispute.repository';

export const DISPUTE_OPENED = 'dispute.opened';

/** Người mở: khách, hoặc hệ thống (id và role đều null) khi tự mở từ sự kiện tiền mặt. */
export interface DisputeActor {
  id: string | null;
  role: UserRole | null;
}

@Injectable()
export class DisputeOpenerService {
  constructor(
    private readonly disputes: DisputeRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async open(data: NewDispute, actor: DisputeActor, tx: DbClient): Promise<Dispute> {
    const dispute = await this.disputes.create(data, tx);
    await this.disputes.addHistory(
      {
        disputeId: dispute.id,
        from: null,
        to: 'OPEN',
        actorId: actor.id,
        actorRole: actor.role,
      },
      tx,
    );
    await this.audit.record(
      {
        action: DISPUTE_OPENED,
        entityType: 'dispute',
        entityId: dispute.id,
        actorId: actor.id,
        actorRole: actor.role,
        metadata: { bookingId: dispute.bookingId, kind: dispute.kind },
      },
      tx,
    );
    // Transactional Outbox: payments nghe sự kiện này để chuyển thu nhập của KTV sang HELD (HC-57).
    // occurredAt lấy từ createdAt của dòng vừa ghi để sự kiện và dữ liệu cùng một mốc.
    await this.outbox.enqueue(tx, {
      type: DISPUTE_OPENED,
      aggregateType: 'dispute',
      aggregateId: dispute.id,
      payload: disputeOpenedSchema.parse({
        bookingId: dispute.bookingId,
        disputeId: dispute.id,
        occurredAt: dispute.createdAt.toISOString(),
      }),
    });
    return dispute;
  }
}
