/**
 * Layer domain HC-105: xác định trạng thái thu tiền cho KTV.
 * TechnicianCollectionService gọi với dữ liệu đã đọc và mốc thời gian của lần đọc.
 */
import type { BookingStatus, TechnicianCollection } from '@homecare/shared';

interface CollectionSnapshot {
  bookingId: string;
  booking: { status: BookingStatus; paymentStatus: 'UNPAID' | 'PAID'; total: number };
  hasServiceDebt?: boolean;
  gateway?: { expiresAt: Date } | null;
  settled?: { method: NonNullable<TechnicianCollection['method']>; paidAt: Date | null } | null;
}

export function resolveTechnicianCollection(
  { bookingId, booking, hasServiceDebt, gateway, settled }: CollectionSnapshot,
  now: Date,
): TechnicianCollection {
  const base = { bookingId, total: booking.total, method: null, expiresAt: null, paidAt: null };

  // PAY-7 và HC-102: luôn trả tổng T của lịch, kể cả trước khi lịch đủ điều kiện thu.
  if (booking.paymentStatus === 'PAID') {
    return {
      ...base,
      state: 'PAID',
      method: settled?.method ?? null,
      paidAt: settled?.paidAt?.toISOString() ?? null,
    };
  }
  if (booking.status !== 'WORK_DONE') return { ...base, state: 'NOT_READY' };

  // PAY-3: nợ dịch vụ phải trả qua cổng của khoản nợ nên ưu tiên trước các lượt thu của lịch.
  if (hasServiceDebt) return { ...base, state: 'DEBT_REPORTED' };

  // ADR-0009: cổng giữ lượt thu đến đúng hạn để tránh thu hai lần.
  if (gateway && gateway.expiresAt > now) {
    return {
      ...base,
      state: 'GATEWAY_PENDING',
      method: 'GATEWAY',
      expiresAt: gateway.expiresAt.toISOString(),
    };
  }

  return { ...base, state: 'READY' };
}
