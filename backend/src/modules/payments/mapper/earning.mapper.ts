/**
 * Layer Mapper HC-57: đổi bút toán Prisma thành hợp đồng API dành cho khách và KTV.
 * EarningService gọi để thống nhất giờ UTC và giữ sourceKey trong nội bộ.
 */
import type { EarningEntry } from '@homecare/shared';
import type { TechnicianLedgerEntry } from '../../../generated/prisma/client';

export function toEarningEntry(entry: TechnicianLedgerEntry): EarningEntry {
  return {
    id: entry.id,
    bookingId: entry.bookingId,
    paymentId: entry.paymentId,
    kind: entry.kind,
    amount: entry.amount,
    status: entry.status,
    availableAt: entry.availableAt.toISOString(),
    releasedAt: entry.releasedAt?.toISOString() ?? null,
    createdAt: entry.createdAt.toISOString(),
  };
}
