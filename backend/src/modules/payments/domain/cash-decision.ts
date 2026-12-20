/**
 * Domain PAY-6/HC-63: xác định khoản tiền mặt còn chờ xử lý.
 * Payments dùng chung khi mở cổng, báo nợ và kiểm tra trước khi đóng khiếu nại.
 */
import type { CashDecision } from '@homecare/shared';

type CashState = { status: string; cashDecision: CashDecision | null } | null;

/** Khách đã phủ nhận và admin chưa kết luận. Dựa vào khoản tiền vì worker có thể chưa mở khiếu nại. */
export function isCashDenied(cash: CashState): boolean {
  return cash?.status === 'FAILED' && cash.cashDecision === null;
}

/** Còn giữ lối tiền mặt: chờ khách xác nhận, hoặc đã phủ nhận mà chưa có kết luận. */
export function isCashAwaitingDecision(cash: CashState): boolean {
  return cash?.status === 'PENDING' || isCashDenied(cash);
}
