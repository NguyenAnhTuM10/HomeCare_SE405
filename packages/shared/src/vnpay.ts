/** Shared kernel của HC-19, dùng chung giao thức VNPay 2.1 theo ADR-0003.
 * Cổng giả lập và backend HC-36 gọi các hàm ký, xác minh trong môi trường Node. */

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

// ADR-0003 dùng HMAC-SHA512 với khóa chung để bên nhận phát hiện query bị sửa.
export function signVnpParams(params: VnpParams, secret: string): string {
  return nodeCrypto().createHmac('sha512', secret).update(buildVnpQuery(params)).digest('hex');
}

// [QUAN TRỌNG] Kiểm tra 128 ký tự hex trước khi giải mã để hai buffer có đúng 64 byte.
// So sánh constant-time để thời gian xử lý không tiết lộ phần chữ ký trùng nhau.
export function verifyVnpSignature(params: VnpParams, secret: string): boolean {
  const received = params[HASH_FIELD];
  if (!received || !SHA512_HEX.test(received)) return false;
  const expected = signVnpParams(params, secret);
  return nodeCrypto().timingSafeEqual(Buffer.from(received, 'hex'), Buffer.from(expected, 'hex'));
}
