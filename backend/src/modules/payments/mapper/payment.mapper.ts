/**
 * Layer mapper HC-105: chuyển trạng thái đã lưu sang hợp đồng đọc chung.
 * PaymentService và CashPaymentService dùng để trả số tiền và mốc thời gian nhất quán.
 */
import type { PaymentDetail } from '@homecare/shared';
import type { Payment } from '../../../generated/prisma/client';

// ADR-0009: số tiền và trạng thái trả từ snapshot DB, mốc UTC dùng chung cho cổng và tiền mặt.
export function toPaymentDetail(payment: Payment): PaymentDetail {
  return {
    bookingId: payment.bookingId,
    status: payment.status,
    amount: payment.amount,
    paidAt: payment.paidAt?.toISOString() ?? null,
    expiresAt: payment.expiresAt.toISOString(),
  };
}
