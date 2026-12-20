/**
 * Layer domain HC-105: xác định trạng thái thu tiền cho KTV.
 * TechnicianCollectionService gọi với dữ liệu đã đọc và mốc thời gian của lần đọc.
 */
import type { BookingStatus, TechnicianCollection } from '@homecare/shared';

interface CollectionSnapshot {
  bookingId: string;
  booking: { status: BookingStatus; paymentStatus: 'UNPAID' | 'PAID'; total: number };
  hasServiceDebt?: boolean;
  cash?: { status: string; expiresAt: Date } | null;
  gateway?: { expiresAt: Date } | null;
  settled?: { method: NonNullable<TechnicianCollection['method']>; paidAt: Date | null } | null;
}

export function resolveTechnicianCollection(
  { bookingId, booking, hasServiceDebt, cash, gateway, settled }: CollectionSnapshot,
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
  if (cash?.status === 'PENDING') {
    return {
      ...base,
      state: 'CASH_PENDING',
      method: 'CASH',
      expiresAt: cash.expiresAt.toISOString(),
    };
  }

  // ADR-0009: cổng chiếm lượt thu đến đúng hạn; tiền mặt chờ đến khi có kết quả xác nhận.
  if (gateway && gateway.expiresAt > now) {
    return {
      ...base,
      state: 'GATEWAY_PENDING',
      method: 'GATEWAY',
      expiresAt: gateway.expiresAt.toISOString(),
    };
  }

  // PAY-6: khi lịch chưa PAID, tiền mặt đã có kết quả thì collect chặn báo lại để chờ xử lý.
  if (cash) return { ...base, state: 'CASH_DISPUTED', method: 'CASH' };
  return { ...base, state: 'READY' };
}
