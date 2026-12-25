/**
 * Layer service: ghi lịch sử, audit và outbox cùng lần đổi tin (spec §5, §6.5).
 * Các use case resale gọi trong transaction, chỉ truyền định danh và trạng thái.
 * Spring: @Service dùng nội bộ. Đường đi: service đang mở giao dịch → đây → bảng lịch sử, audit, outbox, cùng một
 * `tx`.
 */
import { Injectable } from '@nestjs/common';
import type { InspectionGrade, ResaleListingStatus } from '@homecare/shared';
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
    | 'inspection_issued'
    | 'inspection_invalidated'
    | 'listing_expired'
    | 'listing_published'
    | 'listing_hidden'
    | 'listing_sold'
    | 'listing_returned'
    | 'order_cancelled';
  bookingId?: string;
  sellerId?: string;
  expiry?: { inspectionId: string; expiresAt: string };
};

@Injectable()
export class ResaleHistoryService {
  constructor(
    private readonly resale: ResaleRepository,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  // §6.2: nộp phiếu chưa đổi trạng thái tin nên chỉ ghi audit, kể cả khi máy không đạt. Chỉ lưu kết luận,
  // không lưu serial hay ghi chú (§6.5).
  async recordReport(
    report: {
      inspectionId: string;
      bookingId: string;
      technicianId: string;
      grade: InspectionGrade;
    },
    tx: DbClient,
  ) {
    const { inspectionId, bookingId, technicianId, grade } = report;
    await this.audit.record(
      {
        action: 'resale.report_submitted',
        entityType: 'resale_inspection',
        entityId: inspectionId,
        actorId: technicianId,
        actorRole: 'TECHNICIAN',
        metadata: { bookingId, grade },
      },
      tx,
    );
  }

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
      payload: {
        ...metadata,
        ...change.expiry,
        ...(change.sellerId ? { sellerId: change.sellerId } : {}),
      },
    });
  }
}
