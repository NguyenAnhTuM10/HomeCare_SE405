import { ApiError } from '../../../lib/api-client';

/**
 * HC-61: nhớ lần hoàn chưa rõ kết quả của từng giao dịch.
 * Mất phản hồi rồi mở lại hộp thoại hoặc tải lại trang phải gửi đúng khóa cũ, vì khóa mới sẽ tạo khoản hoàn thứ hai.
 */
export interface RefundAttempt {
  key: string;
  amount: number;
  reason: string;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// Server gắn khóa với từng admin nên máy dùng chung cũng phải tách theo người.
const slot = (adminId: string, paymentId: string) => `homecare.refund.${adminId}.${paymentId}`;

export function readAttempt(
  store: Store,
  adminId: string,
  paymentId: string,
): RefundAttempt | null {
  try {
    const value = JSON.parse(store.getItem(slot(adminId, paymentId)) ?? 'null') as RefundAttempt;
    return value && value.key && Number.isInteger(value.amount) && value.reason ? value : null;
  } catch {
    return null;
  }
}

export function saveAttempt(
  store: Store,
  adminId: string,
  paymentId: string,
  attempt: RefundAttempt,
): void {
  store.setItem(slot(adminId, paymentId), JSON.stringify(attempt));
}

export function clearAttempt(store: Store, adminId: string, paymentId: string): void {
  store.removeItem(slot(adminId, paymentId));
}

/** Chỉ lời từ chối rõ ràng mới cho tạo quyết định mới. Mất mạng, hết phiên, quá tải hay 5xx đều chưa biết kết quả. */
export function isFinalRefusal(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    ![401, 408, 429].includes(error.status) &&
    error.code !== 'IDEMPOTENCY_IN_PROGRESS'
  );
}
