/** Cấu hình HC-19 cho tiến trình sandbox theo ADR-0003.
 * Điểm vào nạp biến môi trường và chuyển cấu hình đã kiểm tra cho HTTP và IPN. */

const DEFAULT_PORT = 4100;
const DEFAULT_TMN_CODE = 'HCDEMO01';
const DEFAULT_IPN_URL = 'http://127.0.0.1:4000/api/v1/payments/vnpay/ipn';
const DEFAULT_IPN_DELAY_MS = 30_000;
const MAX_IPN_DELAY_MS = 120_000;
const MAX_PORT = 65_535;

export interface SandboxConfig {
  port: number;
  hashSecret: string;
  tmnCode: string;
  ipnUrl: URL;
  ipnDelayMs: number;
  // Nơi lưu kết quả giao dịch và khoản hoàn (SANDBOX_REFUND_DIRECTORY, giữ tên biến từ HC-62).
  refundDirectory?: string;
}

// Chỉ chấp nhận HTTP(S), tuyệt đối, và không đưa thông tin đăng nhập vào URL.
export function readHttpUrl(value: string): URL | undefined {
  const url = URL.parse(value);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    return undefined;
  }
  return url;
}

// Dùng chung lỗi cấu hình theo tên biến, tránh lộ giá trị trong log khởi động.
function readInteger(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
  name: string,
): number {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(number) || number < min || number > max) {
    throw new Error(`${name} phải là số nguyên từ ${min} đến ${max}`);
  }
  return number;
}

export function loadConfig(env: NodeJS.ProcessEnv): SandboxConfig {
  const hashSecret = env.SANDBOX_HASH_SECRET;
  if (!hashSecret?.trim()) throw new Error('Thiếu SANDBOX_HASH_SECRET');

  const tmnCode = env.SANDBOX_TMN_CODE ?? DEFAULT_TMN_CODE;
  if (!/^[a-z0-9]{8}$/i.test(tmnCode))
    throw new Error('SANDBOX_TMN_CODE phải có 8 ký tự chữ hoặc số');

  // Theo ADR-0003, đích IPN do môi trường quản lý, tách khỏi returnUrl do merchant ký.
  const ipnUrl = readHttpUrl(env.SANDBOX_IPN_URL ?? DEFAULT_IPN_URL);
  if (!ipnUrl) throw new Error('SANDBOX_IPN_URL phải là URL HTTP(S) hợp lệ');

  return {
    port: readInteger(env.SANDBOX_PORT, DEFAULT_PORT, 1, MAX_PORT, 'SANDBOX_PORT'),
    hashSecret,
    tmnCode,
    refundDirectory: env.SANDBOX_REFUND_DIRECTORY?.trim() || undefined,
    ipnUrl,
    ipnDelayMs: readInteger(
      env.SANDBOX_IPN_DELAY_MS,
      DEFAULT_IPN_DELAY_MS,
      0,
      MAX_IPN_DELAY_MS,
      'SANDBOX_IPN_DELAY_MS',
    ),
  };
}
