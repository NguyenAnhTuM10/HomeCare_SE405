import { randomBytes } from 'node:crypto';

const QR_TOKEN_BYTES = 24;

/**
 * HC-50: token tem QR ngẫu nhiên 192-bit, mã hoá base64url (an toàn trong URL).
 * Không dùng id thiết bị nên không thể đoán tem của máy khác từ id.
 */
export function generateQrToken(): string {
  return randomBytes(QR_TOKEN_BYTES).toString('base64url');
}
