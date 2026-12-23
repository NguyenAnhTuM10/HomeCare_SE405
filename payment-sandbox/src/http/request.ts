/** Lớp HTTP của HC-19 kiểm tra dữ liệu VNPay và biểu mẫu trình duyệt.
 * Router chỉ đưa dữ liệu đã xác thực vào phiên thanh toán và domain. */
import { isMobilePaymentReturnUrl, verifyVnpSignature } from '@homecare/shared';
import type { IncomingMessage } from 'node:http';
import { readHttpUrl, type SandboxConfig } from '../config';
import type { PaymentRequest } from '../domain/checkout';
import { isVietQrPurpose } from '../domain/vietqr';

const VNP_AMOUNT_MULTIPLIER = 100;
const MAX_AMOUNT_VND = 2_147_483_647;
const MAX_ORDER_INFO_LENGTH = 255;
const MAX_FORM_BYTES = 4_096;
const FORM_MEDIA_TYPE = 'application/x-www-form-urlencoded';
const JSON_MEDIA_TYPE = 'application/json';

export function readPaymentRequest(
  query: URLSearchParams,
  config: SandboxConfig,
): PaymentRequest | undefined {
  // [QUAN TRỌNG] Mỗi khóa VNPay chỉ có một giá trị để bên ký và bên đọc hiểu giống nhau.
  // Gom vào Map rồi mới tạo object bằng Object.fromEntries: tên khóa do người dùng gửi không bao giờ được
  // gán trực tiếp vào object thường, nên không thể ghi đè prototype (CodeQL js/remote-property-injection).
  const entries = new Map<string, string>();
  for (const [key, value] of query) {
    if (!key.startsWith('vnp_')) continue;
    if (entries.has(key)) return undefined;
    entries.set(key, value);
  }
  const params: Record<string, string> = Object.fromEntries(entries);
  if (!verifyVnpSignature(params, config.hashSecret)) return undefined;

  const {
    vnp_TmnCode: tmnCode,
    vnp_TxnRef: txnRef,
    vnp_Amount: vnpAmount,
    vnp_ReturnUrl: returnTarget,
    vnp_OrderInfo: orderInfo,
    vnp_CreateDate: createDate,
    vnp_ExpireDate: expireDate,
  } = params;
  // Hạn mở là trường tùy chọn; nếu đã ký kèm thì phải đúng định dạng để so theo giờ Việt Nam.
  if (
    tmnCode !== config.tmnCode ||
    !txnRef ||
    !isVietQrPurpose(txnRef) ||
    !vnpAmount ||
    !/^\d{1,12}$/.test(vnpAmount) ||
    !returnTarget ||
    !orderInfo?.trim() ||
    orderInfo.length > MAX_ORDER_INFO_LENGTH ||
    !createDate ||
    !/^\d{14}$/.test(createDate) ||
    (expireDate !== undefined && !/^\d{14}$/.test(expireDate))
  ) {
    return undefined;
  }

  // VNPay truyền VND ×100. Domain và tag 54 VietQR chỉ dùng số nguyên VND theo PAY-7.
  const amountVnd = Number(vnpAmount) / VNP_AMOUNT_MULTIPLIER;
  const candidate = URL.parse(returnTarget);
  const returnUrl =
    candidate && isMobilePaymentReturnUrl(candidate) ? candidate : readHttpUrl(returnTarget);
  if (!returnUrl || !Number.isInteger(amountVnd) || amountVnd <= 0 || amountVnd > MAX_AMOUNT_VND) {
    return undefined;
  }
  return { tmnCode, txnRef, vnpAmount, amountVnd, returnUrl, orderInfo, createDate, expireDate };
}

// Giới hạn lượng dữ liệu nhận vào và chỉ đọc đúng kiểu nội dung mong đợi.
async function readBody(request: IncomingMessage, mediaType: string): Promise<string | undefined> {
  if (request.headers['content-type']?.split(';')[0]?.trim() !== mediaType) {
    request.resume();
    return undefined;
  }
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > MAX_FORM_BYTES) {
      request.resume();
      return undefined;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Biểu mẫu trình duyệt do sandbox cung cấp.
export async function readForm(request: IncomingMessage): Promise<URLSearchParams | undefined> {
  const body = await readBody(request, FORM_MEDIA_TYPE);
  return body === undefined ? undefined : new URLSearchParams(body);
}

// Yêu cầu máy chủ tới máy chủ của API querydr/refund; nội dung hỏng được coi như không có.
export async function readJson(request: IncomingMessage): Promise<unknown> {
  const body = await readBody(request, JSON_MEDIA_TYPE);
  try {
    return JSON.parse(body ?? '') as unknown;
  } catch {
    return undefined;
  }
}
