/**
 * Hợp đồng Strategy HC-36 giữa service thanh toán và cổng.
 * Provider tạo URL checkout và xác thực callback theo giao thức của cổng được cấu hình.
 */
import type { GatewayResult } from '../domain/gateway-result';

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export interface CheckoutPayment {
  txnRef: string;
  amount: number;
  createdAt: Date;
  expiresAt: Date;
  bookingCode: string;
  orderInfo?: string;
}

export interface GatewayRefund {
  refundId: string;
  txnRef: string;
  providerTxnNo: string;
  amount: number;
  paidAmount: number;
  // HC-127: VNPay đối chiếu khoản hoàn bằng vnp_TransactionDate = vnp_CreateDate lúc mở checkout.
  transactionDate: Date;
  // HC-127: người yêu cầu hoàn (vnp_CreateBy), lấy từ admin đã đăng nhập, không lấy từ client.
  createBy: string;
}

// HC-128: hỏi lại cổng (QueryDR) kết quả của một lượt thanh toán hoặc lượt nạp tiền.
export interface GatewayQuery {
  txnRef: string;
  createdAt: Date;
  providerTxnNo?: string | null;
}

/**
 * HC-128: chỉ phản hồi CÓ chữ ký đúng và khớp mã giao dịch mới được mang nghĩa khác `unknown`.
 * - paid: cổng xác nhận đã thu `amount` (VND). - review: đã trừ tiền nhưng nghi ngờ (mã 07).
 * - not_paid: chưa có hoặc không thành công. - unknown: không đủ căn cứ (99, không chữ ký, lỗi mạng).
 */
export type GatewayQueryResult =
  | { outcome: 'paid' | 'review'; amount: number; providerTxnNo: string; code: string }
  | { outcome: 'not_paid'; code: string }
  | { outcome: 'unknown'; code: string | null };

// Cổng khẳng định KHÔNG hoàn tiền (khác với timeout/lỗi mạng là chưa rõ kết quả).
// Chỉ lỗi này mới được phép chuyển khoản hoàn sang FAILED và giải phóng hạn mức.
export class GatewayRefundRejectedError extends Error {
  constructor() {
    super('Gateway rejected the refund');
    this.name = 'GatewayRefundRejectedError';
  }
}

export interface VerifiedCallback {
  result: GatewayResult | null;
  signatureValid: boolean;
  payload: Record<string, string>;
}

// [GoF: Strategy] Service gọi cùng hợp đồng và Nest chọn cách tích hợp cổng theo cấu hình.
export interface PaymentProvider {
  readonly name: string;
  createPaymentUrl(payment: CheckoutPayment, returnUrl: string, ipAddr: string): string;
  verifyCallback(query: unknown, source?: 'ipn' | 'return'): VerifiedCallback;
  refund(refund: GatewayRefund): Promise<string>;
  // Không ném lỗi: mọi trường hợp không chắc chắn trả `unknown` để worker thử lại lượt sau.
  queryTransaction(query: GatewayQuery): Promise<GatewayQueryResult>;
}
