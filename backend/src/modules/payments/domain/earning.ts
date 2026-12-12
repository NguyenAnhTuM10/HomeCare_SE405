/**
 * Layer domain HC-57: Policy thuần cho số tiền và thời điểm giải ngân theo ADR-0009 mục 3.
 * EarningService truyền tiền dịch vụ đã chốt, hoa hồng và đồng hồ để áp dụng cùng luật cho mọi tác nhân.
 */
import type { EarningStatus } from '@homecare/shared';

export const BASIS_POINTS = 10_000;
const EARNING_HOLD_HOURS = 24;
const HOUR_MS = 3_600_000;

export type EarningReleaseReason = 'TIMER' | 'SATISFACTION' | 'DISPUTE_RESOLVED';

// [QUAN TRỌNG] Luồng nghiệp vụ mục 3: voucher do sàn tài trợ nên E chỉ lấy G × (1 − c).
// Tính bằng điểm cơ bản rồi làm tròn xuống đến đồng để giữ Int VND và không trả dư phần lẻ.
export function computeEarning(serviceAmount: number, commissionRateBp: number): number {
  return Math.floor((serviceAmount * (BASIS_POINTS - commissionRateBp)) / BASIS_POINTS);
}

export function computeCashSettlement(earning: number, totalCollected: number): number {
  return earning - totalCollected;
}

export function computeCancellationFeeShare(paidFee: number): number {
  return Math.round((paidFee * 4) / 5);
}

// Luồng nghiệp vụ mục 10: hạn tuyệt đối tính từ lúc thu tiền để relay chậm không dời 24 giờ chờ.
export function earningAvailableAt(paidAt: string): Date {
  return new Date(Date.parse(paidAt) + EARNING_HOLD_HOURS * HOUR_MS);
}

export function canReleaseEarning(
  entry: { status: EarningStatus; availableAt: Date },
  now: Date,
  reason: EarningReleaseReason,
): boolean {
  // [QUAN TRỌNG] PAY-2: chỉ PENDING mới được giải ngân; HELD thắng cả timer lẫn xác nhận hài lòng.
  return entry.status === 'PENDING' && (reason === 'SATISFACTION' || entry.availableAt <= now);
}
