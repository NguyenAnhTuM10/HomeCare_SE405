/**
 * Layer domain (HC-118): cấp mã lịch cùng định dạng cho ca thường và ca bảo hành.
 * BookingCommandService và BookingWarrantyService gọi trước khi ghi lịch.
 */
import { randomBytes } from 'node:crypto';

const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_SUFFIX_LENGTH = 12;

// Mã dễ đọc HC-YYMMDD-XXXXXXXXXXXX theo ngày UTC. Hậu tố base32 có 60 bit ngẫu nhiên,
// nên xác suất đụng rất thấp trong ngày; ràng buộc UNIQUE ở DB vẫn chặn hai mã trùng.
// HC-118: dùng cùng định dạng cho mã ca làm lại bảo hành.
export function generateBookingCode(now: Date): string {
  const date = now.toISOString().slice(2, 10).replaceAll('-', '');
  const suffix = Array.from(
    randomBytes(CODE_SUFFIX_LENGTH),
    (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length],
  ).join('');
  return `HC-${date}-${suffix}`;
}
