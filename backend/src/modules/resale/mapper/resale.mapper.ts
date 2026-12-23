/**
 * Layer mapper resale (spec §6.2, §7): đổi hàng DB và snapshot thành hợp đồng API.
 * Service cung cấp nhãn checklist đã chốt theo phiên bản của phiếu.
 */
import type { ResaleListing, SellerInspection, TechnicianInspection } from '@homecare/shared';
import { inspectionResultSchema } from '@homecare/shared';
import { z } from 'zod';
import type {
  ResaleInspection,
  ResaleListing as ListingRow,
} from '../../../generated/prisma/client';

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

export function inspectionResults(row: ResaleInspection) {
  return z.array(inspectionResultSchema).parse(row.results ?? []);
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
      items: issued
        ? inspectionResults(currentInspection).map(({ code, answer, note }) => ({
            code,
            label: labels.get(code) ?? code,
            answer,
            note: note ?? null,
          }))
        : [],
    };
  }
  return {
    id: row.id,
    category: row.category,
    brand: row.brand,
    model: row.model,
    purchaseYear: row.purchaseYear,
    warrantyUntil: dateOnly(row.warrantyUntil),
    hasInvoice: row.hasInvoice,
    warrantyVerified: row.warrantyVerified,
    invoiceVerified: row.invoiceVerified,
    photoKeys,
    photos: photoKeys.map(photoIdOf),
    status: row.status,
    hiddenReason: row.hiddenReason,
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
  return {
    bookingId,
    item: { ...item, photos: photoKeys.map(photoIdOf) },
    checklist,
    report:
      grade && labelPhotoKey && submittedAt && expiresAt
        ? {
            grade,
            serial,
            labelPhoto: photoIdOf(labelPhotoKey),
            results: inspectionResults(row),
            submittedAt: submittedAt.toISOString(),
            expiresAt: expiresAt.toISOString(),
          }
        : null,
  };
}
