/**
 * Layer mapper HC-36: đổi kết quả tất toán sang mã RspCode mà cổng chờ nhận (payments.md mục 4).
 * PaymentIpnService gọi; các service khác không cần biết mã này.
 */
import { VNP_IPN_RESPONSE_CODE, type VnpIpnResponseCode } from '@homecare/shared';
import type { SettlementOutcome } from '../domain/settlement.policy';

// Tách mã của merchant khỏi quyết định nghiệp vụ để IPN giữ đúng hợp đồng VNPay.
const responses: Record<SettlementOutcome, VnpIpnResponseCode> = {
  malformed: VNP_IPN_RESPONSE_CODE.UNKNOWN_ERROR,
  bad_signature: VNP_IPN_RESPONSE_CODE.INVALID_SIGNATURE,
  not_found: VNP_IPN_RESPONSE_CODE.NOT_FOUND,
  amount_mismatch: VNP_IPN_RESPONSE_CODE.INVALID_AMOUNT,
  review: VNP_IPN_RESPONSE_CODE.CONFIRMED,
  double_payment: VNP_IPN_RESPONSE_CODE.ALREADY_CONFIRMED,
  ignored: VNP_IPN_RESPONSE_CODE.ALREADY_CONFIRMED,
  applied: VNP_IPN_RESPONSE_CODE.CONFIRMED,
};

export function toIpnResponseCode(outcome: SettlementOutcome): VnpIpnResponseCode {
  return responses[outcome];
}
