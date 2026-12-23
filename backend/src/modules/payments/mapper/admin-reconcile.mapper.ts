/**
 * HC-61: mapper thuần từ bản ghi Prisma sang hợp đồng đọc đối soát (ngày ISO UTC, số tiền VND).
 */
import type {
  AdminLedgerItem,
  AdminPaymentEventItem,
  AdminPaymentItem,
  AdminRefundItem,
} from '@homecare/shared';
import type {
  Payment,
  PaymentEvent,
  Refund,
  TechnicianLedgerEntry,
} from '../../../generated/prisma/client';

export function toAdminPayment(payment: Payment): AdminPaymentItem {
  return {
    id: payment.id,
    bookingId: payment.bookingId,
    debtId: payment.debtId,
    amount: payment.amount,
    currency: payment.currency,
    method: payment.method,
    provider: payment.provider,
    status: payment.status,
    txnRef: payment.txnRef,
    providerTxnNo: payment.providerTxnNo,
    paidAt: payment.paidAt?.toISOString() ?? null,
    expiresAt: payment.expiresAt.toISOString(),
    createdAt: payment.createdAt.toISOString(),
  };
}

export function toAdminPaymentEvent(event: PaymentEvent): AdminPaymentEventItem {
  return {
    id: event.id,
    paymentId: event.paymentId,
    provider: event.provider,
    kind: event.kind,
    payload: event.payload,
    signatureValid: event.signatureValid,
    createdAt: event.createdAt.toISOString(),
  };
}

export function toAdminRefund(refund: Refund): AdminRefundItem {
  return {
    id: refund.id,
    paymentId: refund.paymentId,
    amount: refund.amount,
    reason: refund.reason,
    status: refund.status,
    actorId: refund.actorId,
    disputeId: refund.disputeId,
    recoverTechnician: refund.recoverTechnician,
    voucherCode: refund.voucherCode,
    providerRefundRef: refund.providerRefundRef,
    succeededAt: refund.succeededAt?.toISOString() ?? null,
    createdAt: refund.createdAt.toISOString(),
  };
}

export function toAdminLedgerItem(
  entry: TechnicianLedgerEntry,
  technician: { fullName: string; technicianCode: string | null } | null,
): AdminLedgerItem {
  return {
    id: entry.id,
    technicianId: entry.technicianId,
    technicianName: technician?.fullName ?? null,
    technicianCode: technician?.technicianCode ?? null,
    bookingId: entry.bookingId,
    paymentId: entry.paymentId,
    kind: entry.kind,
    amount: entry.amount,
    originalAmount: entry.originalAmount,
    status: entry.status,
    availableAt: entry.availableAt.toISOString(),
    releasedAt: entry.releasedAt?.toISOString() ?? null,
    sourceKey: entry.sourceKey,
    createdAt: entry.createdAt.toISOString(),
  };
}
