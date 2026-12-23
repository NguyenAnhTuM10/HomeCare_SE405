/**
 * Layer provider HC-36/HC-126: đọc tham số IPN và trang quay về của VNPay 2.1 thành GatewayResult.
 * VnpayGatewayProvider gọi sau khi kiểm chữ ký. Đây là nơi duy nhất biết mã phản hồi 00, 04, 07, 24 của callback.
 */
import { VNP_AMOUNT_MULTIPLIER, VNP_RESPONSE_CODE } from '@homecare/shared';
import { z } from 'zod';
import type { GatewayResult } from '../domain/gateway-result';

// Chỉ các trường tham gia quyết định mới bắt buộc; provider vẫn ký trên toàn bộ query VNPay.
export const vnpCallbackSchema = z.object({
  vnp_TmnCode: z.string().regex(/^[A-Za-z0-9]{8}$/),
  vnp_TxnRef: z.string().regex(/^[A-Za-z0-9_-]{1,25}$/),
  vnp_Amount: z.string().regex(/^\d{1,12}$/),
  vnp_ResponseCode: z.string().regex(/^\d{2}$/),
  vnp_TransactionStatus: z.string().regex(/^\d{2}$/),
  vnp_TransactionNo: z.string().regex(/^\d{1,15}$/),
});
export type VnpCallback = z.infer<typeof vnpCallbackSchema>;

export function toGatewayResult(params: VnpCallback): GatewayResult {
  const responseCode = params.vnp_ResponseCode;
  const status = params.vnp_TransactionStatus;
  // ADR-0003: nghi ngờ gian lận hoặc ngân hàng đã trừ nhưng chưa hoàn tất cần đối soát trước.
  let outcome: GatewayResult['outcome'] = 'declined';
  if (responseCode === '07' || status === '07' || status === '04') {
    outcome = 'review';
  } else if (responseCode === VNP_RESPONSE_CODE.SUCCESS && status === VNP_RESPONSE_CODE.SUCCESS) {
    outcome = 'paid';
  } else if (responseCode === VNP_RESPONSE_CODE.CANCELLED) {
    outcome = 'cancelled';
  }
  return {
    txnRef: params.vnp_TxnRef,
    providerTxnNo: params.vnp_TransactionNo,
    amount: Number(params.vnp_Amount) / VNP_AMOUNT_MULTIPLIER,
    outcome,
    responseCode,
  };
}
