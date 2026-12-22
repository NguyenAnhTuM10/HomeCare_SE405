/**
 * Layer service: ghi lịch sử, audit và outbox cùng lần đổi tin (spec §5, §6.5).
 * Các use case resale gọi trong transaction, chỉ truyền định danh và trạng thái.
 */
import { Injectable } from '@nestjs/common';
import type { ResaleListingStatus } from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { OutboxService } from '../../../common/outbox/outbox.service';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { ResaleRepository } from '../repository/resale.repository';

type Change = {
  listingId: string;
  from: ResaleListingStatus | null;
  to: ResaleListingStatus;
  actorId: string | null;
  reason:
    | 'listing_created'
    | 'listing_updated'
    | 'inspection_booked'
    | 'inspection_cancelled'
    | 'inspection_issued';
  bookingId?: string;
};

@Injectable()
export class ResaleHistoryService {
  constructor(
    private readonly resale: ResaleRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async record(change: Change, tx: DbClient) {
    const { listingId, from, to, actorId, reason, bookingId } = change;
    await this.resale.addHistory({ listingId, from, to, actorId, reason }, tx);
    // §6.5: không đưa snapshot, hồ sơ hay kết quả vào payload vì có thể chứa dữ liệu riêng.
    const metadata = { listingId, from, to, ...(bookingId ? { bookingId } : {}) };
    const action = `resale.${reason}`;
    await this.audit.record(
      {
        action,
        entityType: 'resale_listing',
        entityId: listingId,
        actorId,
        actorRole: actorId ? 'CUSTOMER' : null,
        metadata,
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: action,
      aggregateType: 'resale_listing',
      aggregateId: listingId,
      payload: metadata,
    });
  }
}
