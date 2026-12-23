/**
 * Layer mapper (HC-63): đổi dòng Prisma của khiếu nại sang DTO trả cho client (ngày giờ thành ISO).
 * Không lộ version, assigneeId, paymentId: đó là chi tiết nội bộ.
 */
import type { DisputeDetail, Dispute as DisputeDto } from '@homecare/shared';
import type { Dispute } from '../../../generated/prisma/client';

// Chỉ dùng khóa đã lưu trên khiếu nại được phép xem để không lộ ảnh của vụ khác.
// Khiếu nại lệch tiền do hệ thống mở không có ảnh của khách.
const photoKeysOf = (row: Dispute) => (row.kind === 'CASH_MISMATCH' ? [] : row.photoKeys);

/** `photoId` là tên file trong khóa `disputes/<customerId>/<photoId>.jpg` (xem DisputeService.uploadPhoto). */
const photoIdOf = (key: string) => key.slice(key.lastIndexOf('/') + 1, -'.jpg'.length);

export const findPhotoKey = (row: Dispute, photoId: string) =>
  photoKeysOf(row).find((key) => photoIdOf(key) === photoId);

export function toDisputeDetail(row: Dispute): DisputeDetail {
  return { ...toDispute(row), photos: photoKeysOf(row).map(photoIdOf) };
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
