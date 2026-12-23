/**
 * Layer service: phần đọc của trang quản trị (spec §7). Tách khỏi phần quyết định để hai file đều ngắn.
 * Tên người dùng lấy qua cổng công khai của `identity`, mỗi người một lần cho cả trang.
 * Spring: @Service, chỉ đọc. Đường đi: ResaleAdminController → đây → hai repository → mapper.
 */
import { Injectable } from '@nestjs/common';
import type {
  AdminResaleListingDetail,
  AdminResaleListingPage,
  AdminResaleListingsQuery,
  AdminResaleReportDetail,
  AdminResaleReportPage,
  AdminResaleReportsQuery,
  ResaleTechnicianStat,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { decodeMarketCursor, encodeMarketCursor } from '../domain/market-cursor';
import {
  firstInspectionResults,
  gradedRepair,
  inspectionResults,
  listingSummary,
  photoIdOf,
  readItemSnapshot,
  reportSummary,
  toInspectionItems,
  unknownName,
} from '../mapper/resale.mapper';
import { ResaleRepository } from '../repository/resale.repository';
import { CatalogService } from '../../catalog';
import { UserDirectoryService } from '../../identity';
import { ResaleModerationRepository } from '../repository/resale-moderation.repository';

// §7: con trỏ mang cả thời điểm và id để không mất hàng khi trùng thời điểm.
function position(cursor?: string) {
  if (!cursor) return null;
  const decoded = decodeMarketCursor(cursor);
  if (!decoded) throw new AppException('VALIDATION_FAILED', 'Con trỏ phân trang không hợp lệ', 400);
  return { id: decoded.id, at: decoded.publishedAt };
}

function nextCursor(rows: { id: string; createdAt: Date }[], limit: number): string | null {
  if (rows.length <= limit) return null;
  const last = rows[limit - 1];
  return encodeMarketCursor(last.createdAt.toISOString(), last.id);
}

@Injectable()
export class ResaleAdminQueryService {
  constructor(
    private readonly moderation: ResaleModerationRepository,
    private readonly people: UserDirectoryService,
    private readonly catalog: CatalogService,
    private readonly resale: ResaleRepository,
  ) {}

  async listings(query: AdminResaleListingsQuery): Promise<AdminResaleListingPage> {
    const filter = query.status === 'SUSPENDED' ? { suspended: true } : { status: query.status };
    const rows = await this.moderation.listListings(
      filter,
      query.limit + 1,
      position(query.cursor),
    );
    const page = rows.slice(0, query.limit);
    const [names, blocked, counts] = await Promise.all([
      this.names(page.map(({ sellerId }) => sellerId)),
      this.moderation.blockedAmong(page.map(({ sellerId }) => sellerId)),
      this.moderation.openReportCounts(page.map(({ id }) => id)),
    ]);
    return {
      items: page.map((row) => listingSummary(row, names, blocked, counts)),
      nextCursor: nextCursor(rows, query.limit),
    };
  }

  async listing(id: string): Promise<AdminResaleListingDetail> {
    return this.listingDetail(id);
  }

  async reports(query: AdminResaleReportsQuery): Promise<AdminResaleReportPage> {
    const rows = await this.moderation.listReports(
      query.status,
      query.limit + 1,
      position(query.cursor),
    );
    const page = rows.slice(0, query.limit);
    const names = await this.names(page.map(({ reporterId }) => reporterId));
    return {
      items: page.map((row) => reportSummary(row, names)),
      nextCursor: nextCursor(rows, query.limit),
    };
  }

  async report(id: string): Promise<AdminResaleReportDetail> {
    const row = await this.moderation.findReport(id);
    if (!row) throw AppException.notFound('Không tìm thấy báo cáo');
    const [names, listingDetail] = await Promise.all([
      this.names([row.reporterId]),
      this.listingDetail(row.listingId, row.inspectionId),
    ]);
    return {
      ...reportSummary(row, names),
      photos: row.photoKeys.map(photoIdOf),
      resolution: row.resolution,
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
      listingDetail,
    };
  }

  async technicianStats(): Promise<ResaleTechnicianStat[]> {
    const counts = await this.moderation.technicianCounts();
    const names = await this.names(counts.map(({ technicianId }) => technicianId));
    return counts.map((row) => ({
      ...row,
      name: names.get(row.technicianId) ?? unknownName,
    }));
  }
  // §6.6: chi tiết báo cáo luôn đối chiếu phiếu gốc, kể cả khi tin đã kiểm định lại.
  private async listingDetail(
    id: string,
    reportedInspectionId?: string | null,
  ): Promise<AdminResaleListingDetail> {
    const row = await this.moderation.findListing(id);
    if (!row) throw AppException.notFound('Không tìm thấy tin đăng');
    const inspection =
      reportedInspectionId === undefined
        ? row.currentInspection
        : reportedInspectionId && (await this.resale.findInspectionById(reportedInspectionId));
    const [names, blocked, counts, template] = await Promise.all([
      this.names(
        inspection && inspection.technicianId
          ? [row.sellerId, inspection.technicianId]
          : [row.sellerId],
      ),
      this.moderation.blockedAmong([row.sellerId]),
      this.moderation.openReportCounts([id]),
      inspection && this.catalog.getChecklistTemplate(inspection.checklistTemplateId),
    ]);
    const labels = new Map(template ? template.items.map(({ code, label }) => [code, label]) : []);
    return {
      ...listingSummary(row, names, blocked, counts),
      photos: row.photoKeys.map(photoIdOf),
      inspection: inspection
        ? {
            bookingId: inspection.bookingId,
            technician: inspection.technicianId
              ? {
                  id: inspection.technicianId,
                  name: names.get(inspection.technicianId) ?? unknownName,
                }
              : null,
            grade: inspection.grade,
            serial: inspection.serial,
            labelPhoto: inspection.labelPhotoKey ? photoIdOf(inspection.labelPhotoKey) : null,
            snapshotPhotos: readItemSnapshot(inspection).photoKeys.map(photoIdOf),
            items: toInspectionItems(inspectionResults(inspection), labels),
            // §6.2: giữ kết quả gốc để admin đối chiếu sau khi đã kiểm lại.
            firstItems: inspection.recheckedAt
              ? toInspectionItems(firstInspectionResults(inspection), labels)
              : null,
            repair: gradedRepair(inspection),
            recheckPhotos: inspection.recheckPhotoKeys.map(photoIdOf),
            submittedAt: inspection.submittedAt?.toISOString() ?? null,
            expiresAt: inspection.expiresAt?.toISOString() ?? null,
            invalidated: Boolean(inspection.invalidatedAt),
            underDispute: inspection.disputeOpen,
          }
        : null,
      history: row.history.map(({ from, to, reason, createdAt }) => ({
        from,
        to,
        reason,
        createdAt: createdAt.toISOString(),
      })),
    };
  }

  private async names(ids: string[]): Promise<Map<string, string>> {
    return new Map(
      await Promise.all(
        [...new Set(ids)].map(
          async (id) => [id, (await this.people.getContact(id))?.fullName ?? unknownName] as const,
        ),
      ),
    );
  }
}
