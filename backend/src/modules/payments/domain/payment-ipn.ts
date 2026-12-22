/**
 * Layer domain HC-36/HC-105: policy thuần cho IPN, chỉ cổng được quyết định kết quả theo ADR-0003.
 * PaymentSettlementService truyền snapshot đã khóa cùng kết quả xác minh từ provider.
 */
import {
  VNP_AMOUNT_MULTIPLIER,
  VNP_IPN_RESPONSE_CODE,
  VNP_RESPONSE_CODE,
  type PaymentMethod,
  type PaymentStatus,
  type VnpIpnResponseCode,
} from '@homecare/shared';
import { z } from 'zod';

// Chỉ các trường tham gia quyết định mới bắt buộc; provider vẫn ký trên toàn bộ query VNPay.
export const ipnParamsSchema = z.object({
  vnp_TmnCode: z.string().regex(/^[A-Za-z0-9]{8}$/),
  vnp_TxnRef: z.string().regex(/^[A-Za-z0-9_-]{1,25}$/),
  vnp_Amount: z.string().regex(/^\d{1,12}$/),
  vnp_ResponseCode: z.string().regex(/^\d{2}$/),
  vnp_TransactionStatus: z.string().regex(/^\d{2}$/),
  vnp_TransactionNo: z.string().regex(/^\d{1,15}$/),
});
export type IpnParams = z.infer<typeof ipnParamsSchema>;

interface IpnPayment {
  method: PaymentMethod;
  amount: number;
  status: PaymentStatus;
  expiresAt: Date;
}

type IpnDecision =
  | { code: '00'; review: true }
  | { code: Exclude<VnpIpnResponseCode, '00'> }
  | { code: typeof VNP_IPN_RESPONSE_CODE.CONFIRMED; status: 'SUCCEEDED' | 'CANCELLED' | 'FAILED' };

export function decideIpn(
  payment: IpnPayment | null,
  params: Omit<IpnParams, 'vnp_TmnCode'> | null,
  signatureValid: boolean,
  now: Date,
): IpnDecision {
  // Dữ liệu sai cấu trúc không có đủ trường để đối chiếu. Chữ ký sai thì dừng trước khi tra mã.
  if (!params) return { code: VNP_IPN_RESPONSE_CODE.UNKNOWN_ERROR };
  if (!signatureValid) return { code: VNP_IPN_RESPONSE_CODE.INVALID_SIGNATURE };

  // PAY-6: khoản tiền mặt chỉ có thể được xác nhận qua luồng riêng, kể cả IPN ký đúng.
  if (!payment || payment.method !== 'GATEWAY') return { code: VNP_IPN_RESPONSE_CODE.NOT_FOUND };

  // [QUAN TRỌNG] PAY-7: so số tiền đã lưu theo đơn vị VNPay trước cả nhánh gửi lặp.
  if (Number(params.vnp_Amount) !== payment.amount * VNP_AMOUNT_MULTIPLIER) {
    return { code: VNP_IPN_RESPONSE_CODE.INVALID_AMOUNT };
  }

  // ADR-0003: 07 (nghi ngờ gian lận) và trạng thái 04 (ngân hàng đã trừ tiền nhưng VNPay chưa hoàn tất) đều có
  // thể đã trừ tiền của khách nên chuyển admin kiểm tra, không kết luận thất bại.
  if (
    params.vnp_ResponseCode === '07' ||
    params.vnp_TransactionStatus === '07' ||
    params.vnp_TransactionStatus === '04'
  ) {
    return { code: '00', review: true };
  }
  // PAY-7: lượt đã ghi hủy hoặc thất bại mà cổng lại báo đã thu là tiền thật chưa được ghi nhận:
  // không tự hoàn tất lịch (khách có thể đã trả lượt khác), chuyển admin kiểm tra thay vì bỏ qua.
  if (
    (payment.status === 'FAILED' || payment.status === 'CANCELLED') &&
    params.vnp_ResponseCode === VNP_RESPONSE_CODE.SUCCESS &&
    params.vnp_TransactionStatus === VNP_RESPONSE_CODE.SUCCESS
  ) {
    return { code: '00', review: true };
  }
  // PAY-7: hết hạn chỉ đóng checkout. Các kết quả cuối khác vẫn chặn gửi lặp.
  if (payment.status !== 'PENDING' && payment.status !== 'EXPIRED') {
    return { code: VNP_IPN_RESPONSE_CODE.ALREADY_CONFIRMED };
  }

  // ADR-0009: chỉ hai trường thành công mới xác nhận đã thu tiền và cho phép hoàn tất booking.
  if (
    params.vnp_ResponseCode === VNP_RESPONSE_CODE.SUCCESS &&
    params.vnp_TransactionStatus === VNP_RESPONSE_CODE.SUCCESS
  ) {
    return { code: VNP_IPN_RESPONSE_CODE.CONFIRMED, status: 'SUCCEEDED' };
  }

  // Chỉ xác nhận đã thu mới được vượt hạn, job hết hạn vẫn là nơi đóng lượt chờ.
  if (payment.status === 'EXPIRED' || payment.expiresAt <= now)
    return { code: VNP_IPN_RESPONSE_CODE.ALREADY_CONFIRMED };

  // Cổng vẫn nhận 00 (đã ghi nhận IPN) khi khách hủy hoặc ngân hàng từ chối giao dịch.
  return {
    code: VNP_IPN_RESPONSE_CODE.CONFIRMED,
    status: params.vnp_ResponseCode === VNP_RESPONSE_CODE.CANCELLED ? 'CANCELLED' : 'FAILED',
  };
}
