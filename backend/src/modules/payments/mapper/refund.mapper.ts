/**
 * Layer mapper HC-62/HC-127: dựng phản hồi khoản hoàn từ dòng DB theo hợp đồng @homecare/shared.
 * RefundService, ManualRefundService và RefundCompletionService dùng chung để mọi đường trả cùng một dạng.
 */
import { pendingRefundSchema, type PendingRefund, type RefundResult } from '@homecare/shared';
import type { Payment, Refund } from '../../../generated/prisma/client';
import { refundDestination } from '../domain/refund.policy';

export function toRefundResult(payment: Payment, refund: Refund, succeededAt: Date): RefundResult {
  // Dùng cùng đích hoàn cho phản hồi API và sự kiện, kể cả khi phát lại khoản đã chốt.
  return {
    refundId: refund.id,
    paymentId: payment.id,
    bookingId: payment.bookingId,
    destination: refundDestination(payment.method, refund.providerRefundRef),
    amount: refund.amount,
    voucherCode: refund.voucherCode,
    succeededAt: succeededAt.toISOString(),
  };
}

export function toPendingRefund(
  refund: Refund,
  payment: Pick<Payment, 'bookingId' | 'provider' | 'providerTxnNo'>,
): PendingRefund {
  // DB giữ hai trường nhận xử lý cùng null hoặc cùng có giá trị để API luôn trả một cặp hoàn chỉnh.
  return pendingRefundSchema.parse({
    refundId: refund.id,
    paymentId: refund.paymentId,
    bookingId: payment.bookingId,
    amount: refund.amount,
    reason: refund.reason,
    provider: payment.provider,
    providerTransactionNo: payment.providerTxnNo,
    createdAt: refund.createdAt.toISOString(),
    manualClaim:
      refund.manualClaimedBy && refund.manualClaimedAt
        ? { adminId: refund.manualClaimedBy, claimedAt: refund.manualClaimedAt.toISOString() }
        : null,
  });
}
