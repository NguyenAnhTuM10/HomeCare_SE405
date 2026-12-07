/** Lớp IPN của HC-19 ký callback VNPay và gửi thông báo server-to-server cho HC-36.
 * Router dùng cùng bộ tham số đã ký cho returnUrl theo ADR-0003 và ADR-0009. */
import { signVnpParams, VNP_RESPONSE_CODE } from '@homecare/shared';
import { setTimeout as wait } from 'node:timers/promises';
import type { SandboxConfig } from '../config';
import type { PaymentOutcome, PaymentRequest } from '../domain/checkout';
import { ipnPlan, type IpnScenario } from '../domain/scenario';

const IPN_TIMEOUT_MS = 3_000;
const IPN_RETRY_DELAY_MS = 250;
const VNP_UNSUCCESSFUL_STATUS = '02';
const MERCHANT_RETRY_CODE = '99';
const payDateFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export type SandboxLog = (message: string) => void;

// Giữ nguyên vnp_Amount đã ký lúc mở phiên để HC-36 đối chiếu đúng dữ liệu gốc.
export function buildSignedCallback(
  payment: PaymentRequest,
  outcome: PaymentOutcome,
  transactionNo: string,
  now: Date,
  secret: string,
): Record<string, string> {
  const params = {
    vnp_TmnCode: payment.tmnCode,
    vnp_TxnRef: payment.txnRef,
    vnp_Amount: payment.vnpAmount,
    vnp_OrderInfo: payment.orderInfo,
    vnp_PayDate: payDateFormat.format(now).replace(/\D/g, ''),
    vnp_TransactionNo: transactionNo,
    vnp_ResponseCode: outcome.responseCode,
    vnp_TransactionStatus:
      outcome.responseCode === VNP_RESPONSE_CODE.SUCCESS
        ? VNP_RESPONSE_CODE.SUCCESS
        : VNP_UNSUCCESSFUL_STATUS,
    vnp_BankCode: outcome.bankCode,
    vnp_CardType: outcome.cardType,
  };
  return { ...params, vnp_SecureHash: signVnpParams(params, secret) };
}

// Giữ query ứng dụng, thay toàn bộ vnp_ cũ để merchant chỉ nhận một bộ trường có chữ ký.
export function callbackUrl(base: URL, params: Record<string, string>): URL {
  const url = new URL(base);
  for (const key of new Set(url.searchParams.keys())) {
    if (key.startsWith('vnp_')) url.searchParams.delete(key);
  }
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

async function deliver(url: URL, log: SandboxLog): Promise<boolean> {
  try {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(IPN_TIMEOUT_MS),
    });
    const answer: unknown = response.ok ? await response.json() : undefined;
    const code =
      answer && typeof answer === 'object' && 'RspCode' in answer ? answer.RspCode : undefined;
    const rspCode = typeof code === 'string' && /^\d{2}$/.test(code) ? code : undefined;

    // Chỉ log mã phản hồi đã kiểm tra để không in URL có chữ ký hay nội dung merchant trả về.
    log(`IPN HTTP ${response.status}, RspCode=${rspCode ?? 'không có'}`);
    if (!response.ok) await response.body?.cancel();
    return response.status >= 500 || rspCode === MERCHANT_RETRY_CODE;
  } catch {
    log('Gửi IPN thất bại hoặc phản hồi không đọc được');
    return true;
  }
}

// [QUAN TRỌNG] Chỉ IPN server-to-server có quyền cập nhật payment (ADR-0003/0009).
// Gửi lại cùng URL khi lỗi tạm thời. Kịch bản lặp dùng cùng chữ ký và mã giao dịch.
export async function sendIpn(
  config: SandboxConfig,
  params: Record<string, string>,
  scenario: IpnScenario,
  log: SandboxLog,
): Promise<void> {
  const plan = ipnPlan(scenario, config.ipnDelayMs);
  const url = callbackUrl(config.ipnUrl, params);
  if (plan.corruptSignature) {
    // Chỉ đổi một nibble trên IPN để demo merchant từ chối, returnUrl giữ chữ ký gốc.
    const hash = url.searchParams.get('vnp_SecureHash') ?? '';
    url.searchParams.set('vnp_SecureHash', (hash[0] === '0' ? '1' : '0') + hash.slice(1));
  }
  if (plan.delayMs) await wait(plan.delayMs);
  for (let copy = 0; copy < plan.copies; copy++) {
    const retry = await deliver(url, log);
    if (retry) {
      await wait(IPN_RETRY_DELAY_MS);
      await deliver(url, log);
    }
  }
}
