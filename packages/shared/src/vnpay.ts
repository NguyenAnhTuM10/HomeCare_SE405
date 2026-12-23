/** Shared kernel của HC-19, dùng chung giao thức VNPay 2.1 theo ADR-0003.
 * Cổng giả lập và backend HC-36 gọi các hàm ký, xác minh trong Node và dùng chung mã giao thức. */

export type VnpParams = Readonly<Record<string, string | undefined>>;

// Các mã dùng chung giúp sandbox và HC-36 đọc cùng một kết quả giao dịch.
export const VNP_RESPONSE_CODE = {
  SUCCESS: '00',
  TIMEOUT: '11',
  CANCELLED: '24',
  DECLINED: '51',
  OTP_ATTEMPTS_EXCEEDED: '79',
  INVALID_SIGNATURE: '97',
} as const;

export type VnpResponseCode = (typeof VNP_RESPONSE_CODE)[keyof typeof VNP_RESPONSE_CODE];

// HC-36: mã merchant xác nhận tiếp nhận IPN độc lập với kết quả thu tiền của cổng.
export const VNP_IPN_RESPONSE_CODE = {
  CONFIRMED: '00',
  NOT_FOUND: '01',
  ALREADY_CONFIRMED: '02',
  INVALID_AMOUNT: '04',
  INVALID_SIGNATURE: VNP_RESPONSE_CODE.INVALID_SIGNATURE,
  UNKNOWN_ERROR: '99',
} as const;

export type VnpIpnResponseCode = (typeof VNP_IPN_RESPONSE_CODE)[keyof typeof VNP_IPN_RESPONSE_CODE];

export interface VnpIpnResponse {
  RspCode: VnpIpnResponseCode;
  Message: string;
}

// Giữ đúng nội dung phản hồi của mẫu IPN VNPay 2.1 để cổng đọc và quyết định thử lại.
export const VNP_IPN_RESPONSE_MESSAGE: Readonly<Record<VnpIpnResponseCode, string>> = {
  '00': 'Confirm Success',
  '01': 'Order not Found',
  '02': 'Order already confirmed',
  '04': 'Invalid Amount',
  '97': 'Invalid Checksum',
  '99': 'Unknow error',
};

// VNPay nhận số tiền nhân 100; các module nghiệp vụ tiếp tục lưu số nguyên VND.
export const VNP_AMOUNT_MULTIPLIER = 100;

export const VNP_RESPONSE_MESSAGE: Readonly<Record<VnpResponseCode, string>> = {
  '00': 'Giao dịch thành công',
  '11': 'Giao dịch đã hết hạn',
  '24': 'Khách hàng đã hủy giao dịch',
  '51': 'Số dư không đủ hoặc giao dịch bị từ chối',
  '79': 'Nhập sai OTP quá số lần cho phép',
  '97': 'Chữ ký không hợp lệ',
};

const HASH_FIELD = 'vnp_SecureHash';
const HASH_TYPE_FIELD = 'vnp_SecureHashType';
const SHA512_HEX = /^[0-9a-f]{128}$/i;

// [QUAN TRỌNG] VNPay 2.1 ký các trường vnp_ theo thứ tự khóa, bỏ trường chữ ký.
// URLSearchParams dùng mã hóa form UTF-8 với dấu + cho khoảng trắng như URLEncoder.
export function buildVnpQuery(params: VnpParams): string {
  const query = new URLSearchParams();
  for (const key of Object.keys(params).sort()) {
    const value = params[key];
    if (
      key.startsWith('vnp_') &&
      key !== HASH_FIELD &&
      key !== HASH_TYPE_FIELD &&
      value !== undefined
    ) {
      query.append(key, value);
    }
  }
  return query.toString();
}

// Chỉ nạp crypto khi ký hoặc xác minh để web và Expo vẫn nhập được các schema từ index.
function nodeCrypto() {
  const crypto = process.getBuiltinModule('node:crypto');
  if (!crypto) throw new Error('VNPay yêu cầu mô-đun crypto của Node.js');
  return crypto;
}

// HMAC-SHA512 dùng chung cho query thanh toán và chuỗi '|' của API querydr/refund (vnpay-transaction.ts).
export function hmacVnpData(data: string, secret: string): string {
  return nodeCrypto().createHmac('sha512', secret).update(data).digest('hex');
}

// [QUAN TRỌNG] Kiểm tra 128 ký tự hex trước khi giải mã để hai buffer có đúng 64 byte.
// So sánh constant-time để thời gian xử lý không tiết lộ phần chữ ký trùng nhau.
export function matchesVnpHash(received: string | undefined, expected: string): boolean {
  if (!received || !SHA512_HEX.test(received)) return false;
  return nodeCrypto().timingSafeEqual(Buffer.from(received, 'hex'), Buffer.from(expected, 'hex'));
}

// ADR-0003 dùng HMAC-SHA512 với khóa chung để bên nhận phát hiện query bị sửa.
export function signVnpParams(params: VnpParams, secret: string): string {
  return hmacVnpData(buildVnpQuery(params), secret);
}

export function verifyVnpSignature(params: VnpParams, secret: string): boolean {
  return matchesVnpHash(params[HASH_FIELD], signVnpParams(params, secret));
}
