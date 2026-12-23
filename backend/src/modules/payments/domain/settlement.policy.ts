/**
 * Layer domain HC-36/HC-128: luật thuần quyết định một kết quả từ cổng làm gì với giao dịch đã lưu.
 * PaymentSettlementService truyền dòng đã khóa cùng GatewayResult đã xác minh. Bảng luật: payments.md mục 4.
 * Thay cho payment-ipn.ts: cùng thứ tự xét, không còn mã phản hồi hay trường của VNPay.
 */
import type { PaymentStatus } from '@homecare/shared';
import type { GatewayResult } from './gateway-result';

export type FinalStatus = 'SUCCEEDED' | 'CANCELLED' | 'FAILED';

export type SettlementDecision =
  | { kind: 'apply'; status: FinalStatus }
  | { kind: 'mismatch'; mismatch: 'AMOUNT' | 'REVIEW' | 'DOUBLE_PAYMENT' }
  // Đã có kết quả cuối, hoặc kết quả không thành công đến sau hạn: không đổi và không ghi gì.
  | { kind: 'ignored' };

// Kết cục của một lần nhận kết quả, dùng cho phản hồi IPN, trang quay về và số liệu đối soát.
export type SettlementOutcome =
  | 'malformed'
  | 'bad_signature'
  | 'not_found'
  | 'amount_mismatch'
  | 'review'
  | 'double_payment'
  | 'ignored'
  | 'applied';

export interface SettlementTarget {
  amount: number;
  status: PaymentStatus;
  expiresAt: Date;
  providerTxnNo: string | null;
}

export function decideSettlement(
  target: SettlementTarget,
  result: GatewayResult,
  now: Date,
): SettlementDecision {
  // PAY-7: so số tiền trước cả nhánh gửi lặp để không bỏ sót khoản thu sai.
  if (result.amount !== target.amount) return { kind: 'mismatch', mismatch: 'AMOUNT' };
  if (
    result.outcome === 'review' ||
    (result.outcome === 'paid' && (target.status === 'FAILED' || target.status === 'CANCELLED'))
  ) {
    // Cổng có thể đã thu thật, để admin đối soát trước khi thay đổi giao dịch.
    return { kind: 'mismatch', mismatch: 'REVIEW' };
  }
  if (
    (target.status === 'SUCCEEDED' || target.status === 'REFUNDED') &&
    result.outcome === 'paid' &&
    target.providerTxnNo !== null &&
    result.providerTxnNo !== target.providerTxnNo
  ) {
    // Mã ngân hàng khác trên lượt đã thu là khoản thu thứ hai, cần ghi để admin hoàn.
    return { kind: 'mismatch', mismatch: 'DOUBLE_PAYMENT' };
  }
  if (target.status !== 'PENDING' && target.status !== 'EXPIRED') return { kind: 'ignored' };

  // Hạn chỉ đóng checkout: tiền đã thu vẫn cần ghi nhận dù job đã chuyển EXPIRED.
  if (result.outcome === 'paid') return { kind: 'apply', status: 'SUCCEEDED' };
  if (target.status === 'EXPIRED' || target.expiresAt <= now) return { kind: 'ignored' };
  return { kind: 'apply', status: result.outcome === 'cancelled' ? 'CANCELLED' : 'FAILED' };
}
