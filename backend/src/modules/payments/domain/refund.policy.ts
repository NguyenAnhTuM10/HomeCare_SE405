import type { PaymentMethod, RefundResult } from '@homecare/shared';

// Trừ phần thu nhập của KTV tương ứng với tỷ lệ hoàn tích lũy để các lần hoàn nhỏ không bị mất phần làm tròn.
export function technicianRefundShare(
  grossEarning: number,
  paid: number,
  previouslyRefunded: number,
  amount: number,
): number {
  const basis = BigInt(grossEarning);
  const paidAmount = BigInt(paid);
  const before = (basis * BigInt(previouslyRefunded)) / paidAmount;
  const after = (basis * BigInt(previouslyRefunded + amount)) / paidAmount;
  return Number(after - before);
}

export function fitsRefundLimit(amount: number, paid: number, alreadyReserved: number): boolean {
  return Number.isSafeInteger(amount) && amount > 0 && amount <= paid - alreadyReserved;
}

// HC-127: tiền tố phân biệt mã chuyển khoản do admin nhập với mã hoàn của cổng.
const MANUAL_PREFIX = 'manual:';
// Tiền đã vào Ví trong app: mã tham chiếu là chính khoản hoàn, không có giao dịch nào ở cổng.
const WALLET_PREFIX = 'wallet:';
const MANUAL_MIN_AGE_MS = 60_000;
// Cộng 10 giây chờ cổng trả lời vẫn dưới mốc một phút ở trên, còn dư cho đồng hồ các máy lệch nhau.
const GATEWAY_SEND_WINDOW_MS = 30_000;

export function manualRefundReference(reference: string): string {
  return MANUAL_PREFIX + reference;
}

export function walletRefundReference(refundId: string): string {
  return WALLET_PREFIX + refundId;
}

export function refundDestination(
  method: PaymentMethod,
  providerRefundRef: string | null,
): RefundResult['destination'] {
  if (method === 'CASH') return 'VOUCHER';
  if (providerRefundRef?.startsWith(WALLET_PREFIX)) return 'WALLET';
  return providerRefundRef?.startsWith(MANUAL_PREFIX) ? 'BANK_TRANSFER' : 'GATEWAY';
}

/**
 * Khoản hoàn được vào Ví khi chưa từng gửi sang cổng và chưa admin nào nhận chuyển khoản tay. Khoản đã đi một trong
 * hai đường đó có thể đã trả tiền rồi, nên phải đi tiếp đường cũ dù cấu hình đã đổi (R1: một khoản một đường).
 */
export function canRefundToWallet(refund: {
  gatewayRequestedAt: Date | null;
  manualClaimedBy: string | null;
}): boolean {
  return !refund.gatewayRequestedAt && !refund.manualClaimedBy;
}

// R2: lệnh đã ghi mốc nhưng bị treo quá lâu thì không được gửi nữa, vì admin có thể đã nhận và chuyển khoản.
export function canSendGatewayRequest(requestedAt: Date, nowMs: number): boolean {
  return nowMs - requestedAt.getTime() < GATEWAY_SEND_WINDOW_MS;
}

// R2: lần gửi gần nhất mới quyết định cổng còn có thể đang xử lý hay không.
export function canClaimManualRefund(
  refund: { gatewayRequestedAt: Date | null; createdAt: Date },
  now: Date,
): boolean {
  return (
    now.getTime() - (refund.gatewayRequestedAt ?? refund.createdAt).getTime() >= MANUAL_MIN_AGE_MS
  );
}
