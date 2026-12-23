/**
 * Layer service: quyết định của admin (spec §5, §6.6) và phần ẩn tin khi tài khoản bị khóa.
 * Mọi hàm ghi: khóa đúng thứ tự → đổi dữ liệu → lịch sử tin, audit kèm lý do, outbox trong cùng giao dịch.
 * Spring: @Service. Đường đi: ResaleAdminController hoặc AccountLockedListener → đây → hai repository, audit,
 * outbox.
 */
import { Injectable } from '@nestjs/common';
import type { AdminResaleResolveInput, AdminResaleRestoreInput } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { UserDirectoryService } from '../../identity';
import { AuditService } from '../../../common/audit/audit.service';
import { redactInspectionText } from '../mapper/resale-market.mapper';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { ResaleModerationRepository } from '../repository/resale-moderation.repository';
import { ResaleRepository } from '../repository/resale.repository';
import { ResaleAccessService } from './resale-access.service';
import { ResaleInspectionService } from './resale-inspection.service';
import { ResaleOfferService } from './resale-offer.service';

type Listing = NonNullable<Awaited<ReturnType<ResaleRepository['findListing']>>>;

const invalidTransition = () =>
  AppException.conflict(
    'RESALE_INVALID_TRANSITION',
    'Không thể thực hiện thao tác ở trạng thái hiện tại',
  );

@Injectable()
export class ResaleModerationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resale: ResaleRepository,
    private readonly moderation: ResaleModerationRepository,
    private readonly access: ResaleAccessService,
    private readonly offers: ResaleOfferService,
    private readonly inspections: ResaleInspectionService,
    private readonly outbox: OutboxService,
    private readonly people: UserDirectoryService,
    private readonly audit: AuditService,
  ) {}

  // Chỉ đặt cờ, không đổi `status`; đóng đề nghị. Đang treo rồi: RESALE_INVALID_TRANSITION.
  async suspend(adminId: string, listingId: string, reason: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const listing = await this.lockListing(listingId, tx);
      if (listing.suspended) throw invalidTransition();
      await this.suspendListing(listing, reason, tx);
      await this.recordDecision('listing_suspended', adminId, reason, listing, tx);
    });
  }

  // Bỏ cờ; kèm `invalidateReport` thì vô hiệu phiếu trong cùng giao dịch nên tin không hiện lại.
  async restore(adminId: string, listingId: string, input: AdminResaleRestoreInput): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const listing = await this.lockListing(listingId, tx);
      if (!listing.suspended) throw invalidTransition();
      if (input.invalidateReport) await this.invalidate(listing.currentInspectionId, tx);
      await this.resale.updateListing(
        listingId,
        {
          suspended: false,
          suspendReason: null,
        },
        tx,
      );
      await this.recordDecision('listing_restored', adminId, input.reason, listing, tx);
    });
  }

  // DISMISS hoặc SUSPEND. Khi SUSPEND, các báo cáo OPEN khác của cùng tin cũng được đóng. Xử lý lần hai bị từ chối.
  async resolve(adminId: string, reportId: string, input: AdminResaleResolveInput): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const report = await this.moderation.findReport(reportId, tx);
      if (!report) throw AppException.notFound('Không tìm thấy báo cáo');
      const listing = await this.lockListing(report.listingId, tx);
      const suspend = input.outcome === 'SUSPEND';
      const resolution = {
        status: suspend ? ('ACTIONED' as const) : ('DISMISSED' as const),
        resolvedBy: adminId,
        resolution: input.reason,
        resolvedAt: new Date(),
      };
      // §6.6: chỉ một admin được xử lý báo cáo; khóa tin cũng tuần tự hóa việc đóng các báo cáo cùng tin.
      if (!(await this.moderation.resolveReports({ id: reportId }, resolution, tx)))
        throw invalidTransition();
      // §6.5: giữ serial của phiếu được báo cáo để che audit kể cả khi tin đã đổi phiếu.
      const reportedInspection = report.inspectionId
        ? await this.resale.findInspectionById(report.inspectionId, tx)
        : null;
      if (suspend) {
        if (!listing.suspended) await this.suspendListing(listing, input.reason, tx);
        if (input.invalidateReport && reportedInspection)
          await this.inspections.invalidateInspection(reportedInspection, tx);
        await this.moderation.resolveReports({ listingId: listing.id }, resolution, tx);
      }
      await this.recordDecision(
        'report_resolved',
        adminId,
        input.reason,
        listing,
        tx,
        reportId,
        reportedInspection?.serial,
      );
    });
  }

  // Khóa mục đồ cũ: ghi khóa, ẩn mọi tin đang đăng (BLOCKED), đóng đề nghị ở cả vai bán lẫn vai mua.
  async blockUser(adminId: string, userId: string, reason: string): Promise<void> {
    if (!(await this.people.getContact(userId)))
      throw AppException.notFound('Không tìm thấy người dùng');
    await this.prisma.$transaction(async (tx) => {
      await this.access.lockUsers([userId], tx);
      if (await this.moderation.activeBlock(userId, tx)) throw invalidTransition();
      await this.moderation.createBlock({ userId, reason, blockedBy: adminId }, tx);
      await this.takeDown(userId.toLowerCase(), tx, adminId, reason);
      await this.recordUserDecision('user_blocked', adminId, userId, reason, tx);
    });
  }

  // Không tự hiện lại tin; người bán phải tự đăng lại.
  async unblockUser(adminId: string, userId: string, reason: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.access.lockUsers([userId], tx);
      if (!(await this.moderation.liftBlock(userId, new Date(), tx)))
        throw AppException.notFound('Không tìm thấy khóa mục đồ cũ');
      // §5: lưu quyết định cho các tin đã bị ẩn vì khóa, giữ nguyên trạng thái.
      for (const listingId of await this.moderation.blockedListingIds(userId, tx)) {
        await this.resale.addHistory(
          {
            listingId,
            from: 'HIDDEN',
            to: 'HIDDEN',
            actorId: adminId,
            reason,
          },
          tx,
        );
      }
      await this.recordUserDecision('user_unblocked', adminId, userId, reason, tx);
    });
  }

  // Worker gọi khi `identity` khóa tài khoản: ẩn tin như trên nhưng không ghi khóa mục đồ cũ. Giao lặp vô hại.
  async hideListingsOfLockedAccount(userId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.access.lockUsers([userId], tx);
      // §10: sự kiện giao lại sau khi mở khóa không được gỡ tin mới đăng.
      if (!(await this.people.isAccountLocked(userId, tx))) return;
      await this.takeDown(userId.toLowerCase(), tx);
    });
  }

  // Phần chung của `blockUser` và khóa tài khoản. Nơi gọi đã giữ khóa người dùng.
  private async takeDown(
    userId: string,
    tx: DbClient,
    adminId: string | null = null,
    reason = 'Tài khoản bị khóa',
  ): Promise<void> {
    const [published, buying, selling] = await Promise.all([
      this.moderation.publishedListingIds(userId, tx),
      this.moderation.listingIdsWithActiveOffersFrom(userId, tx),
      this.moderation.listingIdsWithActiveOffersForSeller(userId, tx),
    ]);
    // §6.7: khóa mọi tin liên quan theo id, kể cả khi hai người đã trả giá tin của nhau.
    const buyingIds = new Set(buying);
    for (const id of [...new Set([...published, ...buying, ...selling])].sort()) {
      if (!(await this.resale.lockListing(id, null, tx))) continue;
      const listing = await this.resale.findListing(id, tx);
      if (listing?.sellerId === userId && listing.status === 'PUBLISHED') {
        await this.resale.updateListing(id, { status: 'HIDDEN', hiddenReason: 'BLOCKED' }, tx);
        await this.offers.closeForListing(id, tx);
        await this.resale.addHistory(
          {
            listingId: id,
            from: 'PUBLISHED',
            to: 'HIDDEN',
            actorId: adminId,
            reason,
          },
          tx,
        );
        await this.outbox.enqueue(tx, {
          type: 'resale.listing_hidden',
          aggregateType: 'resale_listing',
          aggregateId: id,
          payload: { listingId: id, from: 'PUBLISHED', to: 'HIDDEN' },
        });
      } else if (listing?.sellerId === userId) {
        await this.offers.closeForListing(id, tx);
      } else if (buyingIds.has(id)) {
        await this.offers.closeForBuyer(id, userId, tx);
      }
    }
  }
  private async lockListing(id: string, tx: DbClient): Promise<Listing> {
    const locked = await this.resale.lockListing(id, null, tx);
    const listing = locked && (await this.resale.findListing(id, tx));
    if (!listing) throw AppException.notFound('Không tìm thấy tin đăng');
    return listing;
  }

  private async invalidate(inspectionId: string | null, tx: DbClient): Promise<void> {
    if (!inspectionId) return;
    const inspection = await this.resale.findInspectionById(inspectionId, tx);
    if (inspection) await this.inspections.invalidateInspection(inspection, tx);
  }

  private async suspendListing(listing: Listing, reason: string, tx: DbClient): Promise<void> {
    await this.resale.updateListing(listing.id, { suspended: true, suspendReason: reason }, tx);
    await this.offers.closeForListing(listing.id, tx);
    // §10: thông báo người bán chỉ mang mã tin và mã người nhận.
    await this.outbox.enqueue(tx, {
      type: 'resale.listing_suspended',
      aggregateType: 'resale_listing',
      aggregateId: listing.id,
      payload: { listingId: listing.id, sellerId: listing.sellerId },
    });
  }

  private async recordDecision(
    action: 'listing_suspended' | 'listing_restored' | 'report_resolved',
    adminId: string,
    reason: string,
    listing: Listing,
    tx: DbClient,
    reportId?: string,
    reportedSerial: string | null = null,
  ): Promise<void> {
    const updated = await this.resale.findListing(listing.id, tx);
    await this.resale.addHistory(
      {
        listingId: listing.id,
        from: listing.status,
        to: updated?.status ?? listing.status,
        actorId: adminId,
        reason,
      },
      tx,
    );
    const entityType = reportId ? 'resale_report' : 'resale_listing';
    const entityId = reportId ?? listing.id;
    await this.audit.record(
      {
        action: `resale.${action}`,
        entityType,
        entityId,
        actorId: adminId,
        actorRole: 'ADMIN',
        metadata: {
          listingId: listing.id,
          reason: redactInspectionText(
            reason,
            listing.currentInspection?.serial ?? null,
            reportedSerial,
          ),
        },
      },
      tx,
    );
    if (action === 'listing_suspended') return;
    await this.outbox.enqueue(tx, {
      type: `resale.${action}`,
      aggregateType: entityType,
      aggregateId: entityId,
      payload: { listingId: listing.id },
    });
  }

  private async recordUserDecision(
    action: 'user_blocked' | 'user_unblocked',
    adminId: string,
    userId: string,
    reason: string,
    tx: DbClient,
  ): Promise<void> {
    await this.audit.record(
      {
        action: `resale.${action}`,
        entityType: 'resale_user_block',
        entityId: userId,
        actorId: adminId,
        actorRole: 'ADMIN',
        metadata: { reason: redactInspectionText(reason, null) },
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: `resale.${action}`,
      aggregateType: 'resale_user_block',
      aggregateId: userId,
      payload: { userId },
    });
  }
}
