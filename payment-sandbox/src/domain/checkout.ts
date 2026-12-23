/** Domain HC-19 và HC-80 quy định kết quả theo thẻ, OTP và báo nhận tiền VietQR.
 * HTTP gọi các hàm thuần để chuyển bước rồi chuyển kết quả cho IPN theo ADR-0003. */
import { VNP_RESPONSE_CODE, type VnpResponseCode } from '@homecare/shared';

export interface PaymentRequest {
  tmnCode: string;
  txnRef: string;
  amountVnd: number;
  vnpAmount: string;
  returnUrl: URL;
  orderInfo: string;
  createDate: string;
  // Hạn mở checkout do merchant ký, tách khỏi thời gian lưu phiên của cổng.
  expireDate?: string;
}

// S1/S2 đối chiếu cùng ba trường để một mã giao dịch luôn chỉ đại diện cho một khoản thu.
export function matchesPaymentRequest(
  payment: PaymentRequest,
  previous: Pick<PaymentRequest, 'vnpAmount' | 'orderInfo' | 'createDate'>,
): boolean {
  return (
    previous.vnpAmount === payment.vnpAmount &&
    previous.orderInfo === payment.orderInfo &&
    previous.createDate === payment.createDate
  );
}

export const TEST_CARD = {
  number: '9704198526191432198',
  holder: 'NGUYEN VAN A',
  issueDate: '07/15',
} as const;
export const DECLINED_CARD_NUMBER = '9704195798459170488';
export const TEST_OTP = '123456';
export const MAX_OTP_ATTEMPTS = 3;

const VISIBLE_CARD_DIGITS = 4;
export type PaymentMethod = 'card' | 'qr';

const PAYMENT_CHANNEL = {
  card: { bankCode: 'NCB', cardType: 'ATM' },
  qr: { bankCode: 'VIETQR', cardType: 'QRCODE' },
} as const;

export interface PaymentOutcome {
  responseCode: VnpResponseCode;
  bankCode: string;
  cardType: string;
}

type OtpStep = { kind: 'otp'; maskedCard: string; wrongAttempts: number };
type ResultStep = { kind: 'result'; outcome: PaymentOutcome };

// State machine dùng kiểu phân biệt và hàm thuần để mỗi bước chỉ nhận thao tác tương ứng.
export type CheckoutStep = { kind: 'method' } | OtpStep | ResultStep;

export function paymentOutcome(
  method: PaymentMethod,
  responseCode: VnpResponseCode,
): PaymentOutcome {
  return { ...PAYMENT_CHANNEL[method], responseCode };
}

// ADR-0003 giữ số thẻ trong lần gửi form. Phiên OTP chỉ giữ bốn số cuối đã che phần còn lại.
export function submitCard(
  number: string,
  holder: string,
  issueDate: string,
): OtpStep | ResultStep {
  if (
    number.trim() !== TEST_CARD.number ||
    holder.trim().toUpperCase() !== TEST_CARD.holder ||
    issueDate.trim() !== TEST_CARD.issueDate
  ) {
    return { kind: 'result', outcome: paymentOutcome('card', VNP_RESPONSE_CODE.DECLINED) };
  }
  return {
    kind: 'otp',
    maskedCard: `•••• ${TEST_CARD.number.slice(-VISIBLE_CARD_DIGITS)}`,
    wrongAttempts: 0,
  };
}

// Đếm OTP ở server để tải lại trang hoặc sửa form vẫn không đặt lại số lượt.
export function submitOtp(step: OtpStep, otp: string): OtpStep | ResultStep {
  if (otp === TEST_OTP) {
    return { kind: 'result', outcome: paymentOutcome('card', VNP_RESPONSE_CODE.SUCCESS) };
  }
  const wrongAttempts = step.wrongAttempts + 1;
  if (wrongAttempts >= MAX_OTP_ATTEMPTS) {
    return {
      kind: 'result',
      outcome: paymentOutcome('card', VNP_RESPONSE_CODE.OTP_ATTEMPTS_EXCEEDED),
    };
  }
  return { ...step, wrongAttempts };
}
