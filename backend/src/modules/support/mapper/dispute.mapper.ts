/**
 * Layer mapper (HC-63): đổi dòng Prisma của khiếu nại sang DTO trả cho client (ngày giờ thành ISO).
 * Không lộ version, assigneeId, paymentId: đó là chi tiết nội bộ.
 */
import type { Dispute as DisputeDto } from '@homecare/shared';
import type { Dispute } from '../../../generated/prisma/client';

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
