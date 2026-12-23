/**
 * Layer provider HC-127/HC-128: gửi lệnh querydr/refund tới VNPay và đọc câu trả lời (ADR-0003).
 * VnpayGatewayProvider gọi; chữ ký và schema dùng chung với payment-sandbox qua @homecare/shared.
 */
import {
  signVnpFields,
  verifyVnpFields,
  VNP_AMOUNT_MULTIPLIER,
  vnpayTransactionResponseSchema,
  type VnpayTransactionResponse,
} from '@homecare/shared';
import type { GatewayQueryResult } from './payment-provider';

const REQUEST_TIMEOUT_MS = 10_000;
// Mã VNPay khẳng định không hoàn: 04/13 sai loại hoàn, 91 không có giao dịch, 93 sai số tiền, 95 VNPay từ chối.
const REFUND_REFUSED_CODES = new Set(['04', '13', '91', '93', '95']);
// 00 thành công, 05 VNPay đang xử lý, 06 đã gửi sang ngân hàng: VNPay đã nhận yêu cầu hoàn.
const REFUND_ACCEPTED_STATUSES = new Set(['00', '05', '06']);
const REFUND_REFUSED_STATUS = '09';

export interface TransactionAnswer {
  // Mã phản hồi để ghi log, kể cả khi không tin được nội dung.
  code: string | null;
  // Chỉ có khi chữ ký đúng: mọi quyết định về tiền dựa vào đây.
  data: VnpayTransactionResponse | null;
}

const NO_ANSWER: TransactionAnswer = { code: null, data: null };

// Không ném lỗi: mất mạng, quá hạn, HTTP lỗi hay nội dung hỏng đều là "không có câu trả lời".
export async function callTransactionApi(
  url: string,
  params: Record<string, string>,
  requestFields: readonly string[],
  responseFields: readonly string[],
  secret: string,
): Promise<TransactionAnswer> {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...params,
        vnp_SecureHash: signVnpFields(params, requestFields, secret),
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return NO_ANSWER;
    }
    const body = vnpayTransactionResponseSchema.safeParse(await response.json());
    if (!body.success) return NO_ANSWER;
    const code = body.data.vnp_ResponseCode;
    return {
      code: /^\d{2}$/.test(code) ? code : null,
      data: verifyVnpFields(body.data, responseFields, secret) ? body.data : null,
    };
  } catch {
    return NO_ANSWER;
  }
}

export type RefundAnswer =
  { kind: 'accepted'; reference: string } | { kind: 'refused' } | { kind: 'unknown' };

export function readRefundAnswer(
  { data }: TransactionAnswer,
  expected: { tmnCode: string; txnRef: string; amount: string; type: string },
): RefundAnswer {
  if (!data) return { kind: 'unknown' };
  if (
    REFUND_REFUSED_CODES.has(data.vnp_ResponseCode) ||
    data.vnp_TransactionStatus === REFUND_REFUSED_STATUS
  ) {
    // Lời từ chối nêu rõ giao dịch hay merchant khác không được đóng khoản hoàn của mình.
    const foreign =
      (data.vnp_TmnCode && data.vnp_TmnCode !== expected.tmnCode) ||
      (data.vnp_TxnRef && data.vnp_TxnRef !== expected.txnRef);
    return { kind: foreign ? 'unknown' : 'refused' };
  }
  // Không có mã nào để đối soát về sau thì chưa được coi là đã hoàn, dù chữ ký đúng.
  const reference = data.vnp_TransactionNo || data.vnp_ResponseId;
  const accepted =
    reference !== '' &&
    data.vnp_ResponseCode === '00' &&
    ['', 'refund'].includes(data.vnp_Command) &&
    ['', expected.type].includes(data.vnp_TransactionType) &&
    data.vnp_TmnCode === expected.tmnCode &&
    data.vnp_TxnRef === expected.txnRef &&
    data.vnp_Amount === expected.amount &&
    REFUND_ACCEPTED_STATUSES.has(data.vnp_TransactionStatus);
  return accepted ? { kind: 'accepted', reference } : { kind: 'unknown' };
}

export function readQueryAnswer(
  { code, data }: TransactionAnswer,
  expected: { tmnCode: string; txnRef: string },
): GatewayQueryResult {
  const unknown: GatewayQueryResult = { outcome: 'unknown', code };
  if (!data || data.vnp_TmnCode !== expected.tmnCode || data.vnp_TxnRef !== expected.txnRef) {
    return unknown;
  }
  const { vnp_ResponseCode: responseCode, vnp_TransactionStatus: status } = data;
  if (responseCode === '91') return { outcome: 'not_paid', code: responseCode };
  // Loại 02/03 là bản ghi hoàn tiền, trạng thái của nó không nói gì về khoản thu.
  const type = data.vnp_TransactionType;
  if (responseCode !== '00' || (type !== '' && type !== '01')) return unknown;
  if (status === '01' || status === '02') return { outcome: 'not_paid', code: responseCode };

  // 04: ngân hàng đã trừ tiền nhưng VNPay chưa hoàn tất; 07: nghi ngờ gian lận. Cả hai cần admin kiểm tra.
  const outcome =
    status === '07' || status === '04'
      ? 'review'
      : status === '00' && type === '01'
        ? 'paid'
        : null;
  // PAY-7: VNPay trả VND × 100. Không so với số của mình và không chặn trên: số tiền lạ phải tới được
  // service thanh toán để ghi thành sai lệch, thay vì bị bỏ qua ở đây.
  const amount = Number(data.vnp_Amount) / VNP_AMOUNT_MULTIPLIER;
  if (
    !outcome ||
    !/^[1-9]\d{0,9}00$/.test(data.vnp_Amount) ||
    !/^[1-9]\d{0,14}$/.test(data.vnp_TransactionNo)
  ) {
    return unknown;
  }
  return { outcome, amount, providerTxnNo: data.vnp_TransactionNo, code: responseCode };
}
