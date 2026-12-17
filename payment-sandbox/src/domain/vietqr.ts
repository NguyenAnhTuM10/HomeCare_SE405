/** Domain HC-80 tạo chuỗi VietQR động theo EMVCo/NAPAS cho trang QR của HC-19.
 * HTTP đưa số tiền VND và mã giao dịch vào hàm thuần, rồi mã hóa chuỗi thành SVG. */

const NAPAS_GUID = 'A000000727';
const TRANSFER_TO_ACCOUNT = 'QRIBFTTA';
const CURRENCY_VND = '704';
const COUNTRY_VIETNAM = 'VN';
const CRC_TAG_AND_LENGTH = '6304';
const BYTE_BITS = 8;
const CRC_INITIAL = 0xffff;
const CRC_POLYNOMIAL = 0x1021;
const CRC_HIGH_BIT = 0x8000;
const CRC_MASK = 0xffff;
const CRC_HEX_LENGTH = 4;

export const VIETQR_DEMO_ACCOUNT = { bankBin: '970436', accountNumber: '0000000000' } as const;
export const VIETQR_MAX_PURPOSE_LENGTH = 25;

function tlv(tag: string, value: string): string {
  return tag + String(value.length).padStart(2, '0') + value;
}

// [QUAN TRỌNG] EMVCo dùng CRC16-CCITT với đa thức 0x1021, khởi tạo 0xFFFF.
// Tính trên mọi byte UTF-8 cho tới hết header 6304 để máy quét phát hiện chuỗi bị sai.
export function crc16Ccitt(value: string): string {
  let crc = CRC_INITIAL;
  for (const byte of new TextEncoder().encode(value)) {
    crc ^= byte << BYTE_BITS;
    for (let bit = 0; bit < BYTE_BITS; bit++) {
      crc = ((crc << 1) ^ (crc & CRC_HIGH_BIT ? CRC_POLYNOMIAL : 0)) & CRC_MASK;
    }
  }
  return crc.toString(16).toUpperCase().padStart(CRC_HEX_LENGTH, '0');
}

export function isVietQrPurpose(txnRef: string): boolean {
  return txnRef.length <= VIETQR_MAX_PURPOSE_LENGTH && /^[a-z0-9_-]+$/i.test(txnRef);
}

export function buildVietQrPayload(amountVnd: number, txnRef: string): string {
  if (!Number.isSafeInteger(amountVnd) || amountVnd <= 0 || !isVietQrPurpose(txnRef)) {
    throw new RangeError('Số tiền hoặc mã giao dịch VietQR không hợp lệ');
  }

  // NAPAS lồng BIN và tài khoản demo trong 38/01. 62/08 giữ nguyên mã giao dịch để đối chiếu.
  const account =
    tlv('00', VIETQR_DEMO_ACCOUNT.bankBin) + tlv('01', VIETQR_DEMO_ACCOUNT.accountNumber);
  const merchantAccount =
    tlv('00', NAPAS_GUID) + tlv('01', account) + tlv('02', TRANSFER_TO_ACCOUNT);
  const payload = [
    tlv('00', '01'),
    tlv('01', '12'),
    tlv('38', merchantAccount),
    tlv('53', CURRENCY_VND),
    tlv('54', String(amountVnd)),
    tlv('58', COUNTRY_VIETNAM),
    tlv('62', tlv('08', txnRef)),
    CRC_TAG_AND_LENGTH,
  ].join('');
  return payload + crc16Ccitt(payload);
}
