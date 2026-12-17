/**
 * Hợp đồng Strategy HC-36 giữa service thanh toán và cổng.
 * Provider tạo URL checkout và xác thực callback theo giao thức của cổng được cấu hình.
 */
import type { IpnParams } from '../domain/payment-ipn';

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
}

// Cổng khẳng định KHÔNG hoàn tiền (khác với timeout/lỗi mạng là chưa rõ kết quả).
// Chỉ lỗi này mới được phép chuyển khoản hoàn sang FAILED và giải phóng hạn mức.
export class GatewayRefundRejectedError extends Error {
  constructor() {
    super('Gateway rejected the refund');
    this.name = 'GatewayRefundRejectedError';
  }
}

export interface VerifiedCallback {
  params: IpnParams | null;
  signatureValid: boolean;
  payload: Record<string, string>;
}

// [GoF: Strategy] Service gọi cùng hợp đồng và Nest chọn cách tích hợp cổng theo cấu hình.
export interface PaymentProvider {
  readonly name: string;
  createPaymentUrl(payment: CheckoutPayment, returnUrl: string, ipAddr: string): string;
  verifyCallback(query: unknown): VerifiedCallback;
  refund(refund: GatewayRefund): Promise<string>;
}
