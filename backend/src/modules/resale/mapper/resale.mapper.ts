/**
 * Layer mapper resale (spec §6.2, §7): đổi hàng DB và snapshot thành hợp đồng API.
 * Service cung cấp nhãn checklist đã chốt theo phiên bản của phiếu.
 * Spring: như lớp chuyển Entity → DTO, nhưng là hàm thường, không cần inject. Service gọi trước khi trả kết quả.
 */
import type {
  AdminResaleListing,
  AdminResaleReport,
  InspectionResult,
  ResaleListing,
  SellerInspection,
  TechnicianInspection,
} from '@homecare/shared';
import { inspectionResultSchema } from '@homecare/shared';
import { z } from 'zod';
import type {
  ResaleInspection,
  ResaleListing as ListingRow,
} from '../../../generated/prisma/client';
import { canPublish, gradeInspection } from '../domain/inspection-grade';
import { mergeRecheck } from '../domain/recheck';
import type { AdminListingRow, AdminReportRow } from '../repository/resale-moderation.repository';

export const unknownName = 'Người dùng HomeCare';

export function photoIdOf(key: string): string {
  return key.slice(key.lastIndexOf('/') + 1, -'.jpg'.length);
}

export function itemSnapshot(row: ListingRow) {
  const { category, brand, model, purchaseYear, warrantyUntil, hasInvoice, photoKeys } = row;
  return {
    category,
    brand,
    model,
    purchaseYear,
    warrantyUntil: dateOnly(warrantyUntil),
    hasInvoice,
    photoKeys,
  };
}

function dateOnly(date: Date | null): string | null {
  return date?.toISOString().slice(0, 10) ?? null;
}

export type ItemSnapshot = ReturnType<typeof itemSnapshot>;

// §6.2: dữ liệu lưu lúc đặt độc lập với các lần sửa hồ sơ sau đó.
export function readItemSnapshot(row: ResaleInspection): ItemSnapshot {
  return row.itemSnapshot as ItemSnapshot;
}

export function firstInspectionResults(row: ResaleInspection) {
  return z.array(inspectionResultSchema).parse(row.results ?? []);
}

// §6.2: lần hai chỉ thay an toàn và vận hành; giữ ngoại hình và giấy tờ của lần một.
export function inspectionResults(row: ResaleInspection) {
  const first = firstInspectionResults(row);
  return row.recheckResults === null ? first : mergeRecheck(first, recheckResults(row));
}

function recheckResults(row: ResaleInspection) {
  return z.array(inspectionResultSchema).parse(row.recheckResults ?? []);
}

// §7: dùng cùng nhãn của mẫu đã chốt để hai lần kiểm đối chiếu được.
export function toInspectionItems(
  results: InspectionResult[],
  labels: ReadonlyMap<string, string>,
): SellerInspection['items'] {
  return results.map(({ code, answer, note }) => ({
    code,
    label: labels.get(code) ?? code,
    answer,
    note: note ?? null,
  }));
}

// §6.2: chỉ đưa tên hạng mục đã chốt và thời điểm kiểm lại vào phần mô tả sửa.
export function repairSummary(row: ResaleInspection) {
  return row.recheckedAt ? { items: row.repairedItems, at: row.recheckedAt.toISOString() } : null;
}

// §6.2: người bán và admin còn thấy sửa xong có đạt không. Người mua chỉ gặp máy đã đạt nên không cần cờ này.
export function gradedRepair(row: ResaleInspection): SellerInspection['repair'] {
  const repair = repairSummary(row);
  return repair && row.grade ? { ...repair, passed: canPublish(row.grade) } : null;
}

export function toListing(
  row: ListingRow & { currentInspection: ResaleInspection | null },
  labels: ReadonlyMap<string, string>,
): ResaleListing {
  const { currentInspection, photoKeys } = row;
  // §4.1: người bán có mã lịch ngay khi đặt; kết quả chỉ hiện khi phiếu được phát hành.
  let inspection: SellerInspection | null = null;
  if (currentInspection) {
    const issued = currentInspection.issuedAt !== null;
    inspection = {
      bookingId: currentInspection.bookingId,
      grade: issued ? currentInspection.grade : null,
      serial: issued ? currentInspection.serial : null,
      expiresAt: issued ? (currentInspection.expiresAt?.toISOString() ?? null) : null,
      listingFee: currentInspection.listingFee,
      underDispute: currentInspection.disputeOpen,
      repair: issued ? gradedRepair(currentInspection) : null,
      items: issued ? toInspectionItems(inspectionResults(currentInspection), labels) : [],
    };
  }
  return {
    id: row.id,
    category: row.category,
    ...(row.title ? { title: row.title } : {}),
    ...(row.condition ? { condition: row.condition } : {}),
    brand: row.brand,
    model: row.model,
    purchaseYear: row.purchaseYear,
    warrantyUntil: dateOnly(row.warrantyUntil),
    hasInvoice: row.hasInvoice,
    warrantyVerified: row.warrantyVerified,
    invoiceVerified: row.invoiceVerified,
    description: row.description,
    photoKeys,
    photos: photoKeys.map(photoIdOf),
    status: row.status,
    hiddenReason: row.hiddenReason,
    suspended: row.suspended,
    askingPrice: row.askingPrice,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    inspection,
  };
}

export function toTechnicianInspection(
  row: ResaleInspection,
  checklist: TechnicianInspection['checklist'],
): TechnicianInspection {
  const { photoKeys, ...item } = readItemSnapshot(row);
  const { bookingId, grade, serial, labelPhotoKey, submittedAt, expiresAt } = row;
  const results = firstInspectionResults(row);
  const report =
    grade && labelPhotoKey && submittedAt && expiresAt
      ? {
          grade: gradeInspection(results),
          serial,
          labelPhoto: photoIdOf(labelPhotoKey),
          results,
          submittedAt: submittedAt.toISOString(),
          expiresAt: expiresAt.toISOString(),
        }
      : null;
  // §6.2: hiển thị riêng lần hai; service còn kiểm trạng thái lịch và lịch sử báo giá.
  return {
    bookingId,
    item: { ...item, photos: photoKeys.map(photoIdOf) },
    checklist,
    report,
    canQuote:
      item.category !== 'AIRCON' &&
      report?.grade === 'FAILED' &&
      !row.recheckedAt &&
      !row.repairQuoteId,
    recheck:
      grade && row.recheckedAt
        ? {
            grade,
            results: recheckResults(row),
            photos: row.recheckPhotoKeys.map(photoIdOf),
            at: row.recheckedAt.toISOString(),
          }
        : null,
  };
}

// §7: trường quản trị được chọn tường minh, tách khỏi phản hồi của người mua và người bán.
export function listingSummary(
  row: AdminListingRow,
  names: Map<string, string>,
  blocked: Set<string>,
  counts: Map<string, number>,
): AdminResaleListing {
  const {
    id,
    category,
    brand,
    model,
    askingPrice,
    status,
    hiddenReason,
    suspended,
    suspendReason,
    sellerId,
  } = row;
  return {
    id,
    category,
    brand,
    model,
    askingPrice,
    status,
    hiddenReason,
    suspended,
    suspendReason,
    grade: row.currentInspection?.grade ?? null,
    seller: {
      id: sellerId,
      name: names.get(sellerId) ?? unknownName,
      blocked: blocked.has(sellerId),
    },
    openReports: counts.get(id) ?? 0,
    createdAt: row.createdAt.toISOString(),
    publishedAt: row.publishedAt?.toISOString() ?? null,
  };
}

export function reportSummary(row: AdminReportRow, names: Map<string, string>): AdminResaleReport {
  const { id, reason, description, status, reporterId, listing } = row;
  return {
    id,
    reason,
    description,
    status,
    reporter: { id: reporterId, name: names.get(reporterId) ?? unknownName },
    listing: { id: listing.id, brand: listing.brand, model: listing.model },
    createdAt: row.createdAt.toISOString(),
  };
}
