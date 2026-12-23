/**
 * Layer service: ẩn tin hết hạn và ghi lịch sử, audit, outbox theo spec §5, §10.
 * Processor và luồng đăng tin cùng máy dùng chung giao dịch và điều kiện bảo vệ.
 * Spring: @Service. Đường đi: ReportExpiryProcessor (đến hạn) hoặc ResaleListingService (đăng máy trùng serial) →
 * đây → ResaleRepository.
 */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { assertListingTransition } from '../domain/listing.state';
import { ResaleRepository } from '../repository/resale.repository';
import { ResaleHistoryService } from './resale-history.service';
import { ResaleOfferService } from './resale-offer.service';

@Injectable()
export class ReportExpiryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resale: ResaleRepository,
    private readonly history: ResaleHistoryService,
    private readonly offers: ResaleOfferService,
  ) {}

  async expire(id: string, inspectionId: string, tx?: DbClient): Promise<void> {
    if (tx) return this.expireLocked(id, inspectionId, tx);
    await this.prisma.$transaction((transaction) =>
      this.expireLocked(id, inspectionId, transaction),
    );
  }

  private async expireLocked(id: string, inspectionId: string, tx: DbClient): Promise<void> {
    // §6.7: khóa tin trước, sau đó đọc lại hạn và id phiếu để bỏ lượt cũ hoặc giao trùng.
    if (!(await this.resale.lockListing(id, null, tx))) return;
    const row = await this.resale.findListing(id, tx);
    const report = row?.currentInspection;
    if (
      row?.status !== 'PUBLISHED' ||
      report?.id !== inspectionId ||
      !report.expiresAt ||
      report.expiresAt.getTime() > Date.now()
    )
      return;

    assertListingTransition(row.status, 'HIDDEN');
    await this.resale.updateListing(id, { status: 'HIDDEN', hiddenReason: 'EXPIRED' }, tx);
    // §6.9: cả job và giải phóng serial đóng đề nghị dưới cùng khóa tin.
    await this.offers.closeForListing(id, tx);
    await this.history.record(
      {
        listingId: id,
        from: row.status,
        to: 'HIDDEN',
        actorId: null,
        reason: 'listing_expired',
        sellerId: row.sellerId,
      },
      tx,
    );
  }
}
