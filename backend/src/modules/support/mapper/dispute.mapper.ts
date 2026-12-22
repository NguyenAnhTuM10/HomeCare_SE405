/**
 * Layer mapper (HC-63): đổi dòng Prisma của khiếu nại sang DTO trả cho client (ngày giờ thành ISO).
 * Không lộ version, assigneeId, paymentId: đó là chi tiết nội bộ.
 */
import type { DisputeDetail, Dispute as DisputeDto } from '@homecare/shared';
import type { Dispute } from '../../../generated/prisma/client';
import type { StorageService } from '../../../infra/storage';

// Chỉ dùng khóa đã lưu trên khiếu nại được phép xem để không lộ ảnh của vụ khác.
// Khiếu nại lệch tiền do hệ thống mở không có ảnh của khách.
const photoKeysOf = (row: Dispute) => (row.kind === 'CASH_MISMATCH' ? [] : row.photoKeys);

/** `photoId` là tên file trong khóa `disputes/<customerId>/<photoId>.jpg` (xem DisputeService.uploadPhoto). */
export const findPhotoKey = (row: Dispute, photoId: string) =>
  photoKeysOf(row).find((key) => key.endsWith(`/${photoId}.jpg`));

export async function toDisputeDetail(
  row: Dispute,
  storage: Pick<StorageService, 'presignGet'>,
): Promise<DisputeDetail> {
  const photos = await Promise.all(
    photoKeysOf(row).map(async (key) => ({ key, url: await storage.presignGet(key) })),
  );
  return { ...toDispute(row), photos };
}

export function toDispute(row: Dispute): DisputeDto {
  return {
    id: row.id,
    bookingId: row.bookingId,
    customerId: row.customerId,
    technicianId: row.technicianId,
    kind: row.kind,
    description: row.description,
    photoKeys: row.photoKeys,
    status: row.status,
    outcome: row.outcome,
    refundAmount: row.refundAmount,
    resolutionNote: row.resolutionNote,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
  };
}
