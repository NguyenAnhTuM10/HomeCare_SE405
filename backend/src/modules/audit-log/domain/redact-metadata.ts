/**
 * HC-69: che thông tin cá nhân trong metadata trước khi trả cho màn nhật ký.
 * Dữ liệu gốc trong audit_logs giữ nguyên; lý do, trạng thái, số tiền và các mã vẫn hiện đủ để điều tra.
 */
const PERSONAL_KEYS = new Set([
  'phone',
  'email',
  // Người dùng có thể gõ nhầm cả mật khẩu vào ô tài khoản nên không được hiện nguyên văn.
  'identifier',
  'line1',
  'address',
  'addressSnapshot',
]);

function mask(value: unknown): string {
  if (typeof value !== 'string' || value.length < 6) return '***';
  // Giữ tên miền email để nhận ra đăng nhập dò tài khoản, che phần định danh người dùng.
  const domain = /^[^@\s]{3,}(@[^@\s]+\.[a-z]{2,})$/i.exec(value)?.[1] ?? '';
  return value.slice(0, 2) + '***' + domain;
}

export function redactMetadata(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactMetadata);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      PERSONAL_KEYS.has(key) && item !== null && item !== undefined
        ? mask(item)
        : redactMetadata(item),
    ]),
  );
}
