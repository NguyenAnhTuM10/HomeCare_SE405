/** Kiểm thử domain HC-80 bằng cách đọc lại các tag VietQR và kiểm CRC16-CCITT. */
import { buildVietQrPayload, crc16Ccitt } from './vietqr';

function parseTlv(payload: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (let cursor = 0; cursor < payload.length;) {
    const tag = payload.slice(cursor, cursor + 2);
    const size = Number(payload.slice(cursor + 2, cursor + 4));
    cursor += 4;
    const value = payload.slice(cursor, cursor + size);
    expect(value).toHaveLength(size);
    expect(result).not.toHaveProperty(tag);
    result[tag] = value;
    cursor += size;
  }
  return result;
}

// Vector chuẩn CRC-16/CCITT-FALSE bắt lỗi giá trị khởi tạo, đa thức và thứ tự bit.
it('khớp vector CRC16-CCITT cố định', () => {
  expect(crc16Ccitt('123456789')).toBe('29B1');
});

// Đọc từng cấp TLV để kiểm BIN, tài khoản giả, số tiền VND và nội dung đối chiếu.
it('tạo VietQR động có đủ trường NAPAS và CRC ở cuối', () => {
  const payload = buildVietQrPayload(125_000, 'HC-19-QR');
  const tags = parseTlv(payload);
  expect(tags).toMatchObject({
    '00': '01',
    '01': '12',
    '53': '704',
    '54': '125000',
    '58': 'VN',
  });
  const bank = parseTlv(tags['38'] ?? '');
  expect(bank).toMatchObject({ '00': 'A000000727', '02': 'QRIBFTTA' });
  expect(parseTlv(bank['01'] ?? '')).toEqual({ '00': '970436', '01': '0000000000' });
  expect(parseTlv(tags['62'] ?? '')).toEqual({ '08': 'HC-19-QR' });
  expect(payload).toMatch(/6304[A-F0-9]{4}$/);
  expect(tags['63']).toBe(crc16Ccitt(payload.slice(0, -4)));
});

// Biên 25 ký tự tránh cắt mã giao dịch khi đưa vào trường 62/08.
it('từ chối số tiền lẻ và mã giao dịch vượt độ dài của NAPAS', () => {
  expect(() => buildVietQrPayload(100.5, 'HC-80')).toThrow(RangeError);
  expect(() => buildVietQrPayload(100, 'X'.repeat(26))).toThrow(RangeError);
  expect(
    parseTlv(parseTlv(buildVietQrPayload(100, 'X'.repeat(25)))['62'] ?? '')['08'],
  ).toHaveLength(25);
});
