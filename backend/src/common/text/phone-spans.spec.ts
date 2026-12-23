/**
 * Unit test của bộ tìm số dùng chung. Phiếu công khai (§6.5) cần cùng vị trí
 * sau chuẩn hóa để gộp vùng che số điện thoại với serial.
 */
import { findPhoneSpans, normalizeContactText, replaceMergedSpans } from './phone-spans';

// §6.5: mỗi ký tự vô hình một ca riêng, để chỉ bỏ vài ký tự là đỏ.
const INVISIBLE = [
  0x00ad, 0x034f, 0x061c, 0x115f, 0x1160, 0x180e, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x202a,
  0x202b, 0x202c, 0x202d, 0x202e, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x2066, 0x2069, 0x3164,
  0xfeff, 0xe0001,
].map((code) => [
  'U+' + code.toString(16).toUpperCase().padStart(4, '0'),
  String.fromCodePoint(code),
]);

// Phím số dạng emoji: chữ số + U+FE0F + U+20E3.
const keycaps = (digits: string) => [...digits].map((digit) => digit + '\uFE0F\u20E3').join('');

describe('phone spans', () => {
  it.each(INVISIBLE)('§6.5 bỏ ký tự vô hình %s chen trong số', (_name, mark) => {
    const text = normalizeContactText(`0912${mark}345${mark}678`);
    expect(text).toBe('0912345678');
  });

  it.each(['FE00', 'FE01', 'FE0E', 'FE0F', '20E3'])(
    '§6.5 bỏ dấu biến thể U+%s khi đứng ngay sau chữ số',
    (hex) => {
      const mark = String.fromCodePoint(parseInt(hex, 16));
      expect(normalizeContactText(`0912${mark}345678`)).toBe('0912345678');
    },
  );

  it('§6.5 phím số dạng emoji không làm lọt số', () => {
    const text = normalizeContactText('Gọi ' + keycaps('0912345678'));
    expect(text).toBe('Gọi 0912345678');
    expect(replaceMergedSpans(text, findPhoneSpans(text, 'inspection'), '•••••')).toBe('Gọi •••••');
  });

  it('§6.5 giữ nguyên emoji thường có dấu biến thể', () => {
    const text = 'Máy đẹp \u2764\uFE0F, cửa xước \u26A0\uFE0F';
    expect(normalizeContactText(text)).toBe(text);
  });

  // §6.5: ngày tháng đứng trước không được nuốt đầu số điện thoại.
  it.each([
    ['Ngày 09/12/2024 09 12 34 56 78', 'Ngày 09/12/2024 •••••'],
    ['Ngày 09-12-2024 0912345678', 'Ngày 09-12-2024 •••••'],
    ['Ngày 09.12.2024 0912345678', 'Ngày 09.12.2024 •••••'],
    ['Ngày 08/03/1999 0912345678', 'Ngày 08/03/1999 •••••'],
    ['Thay 09/12/2024 12:30', 'Thay 09/12/2024 12:30'],
    ['Gọi 0912/345/678', 'Gọi •••••'],
    ['Gọi 09/12/34/56/78', 'Gọi •••••'],
    ['Gọi 09.12.34.56.78', 'Gọi •••••'],
    ['Gọi 09/12/2024/56', 'Gọi •••••'],
    // Số viết trông như ngày: phần sau chỉ còn vừa đủ thì là số điện thoại, không phải ngày.
    ['Gọi 09.12.1987 65', 'Gọi •••••'],
    ['Gọi 09/12/1987-65', 'Gọi •••••'],
    ['Gọi 09-12-1987 6 5', 'Gọi •••••'],
    ['Thay 09/12/2024 5 cm', 'Thay 09/12/2024 5 cm'],
  ])('§6.5 phiếu công khai: %s', (input, expected) => {
    const spans = findPhoneSpans(input, 'inspection');
    expect(replaceMergedSpans(input, spans, '•••••')).toBe(expected);
  });
  it.each([
    'không chín một hai ba bốn năm sáu bảy tám',
    '0 chín 1 hai 3 bốn 5 sáu 7 tám',
    '0901/234/567',
    '０９１２３４５６７８',
    '0912\u200b345678',
  ])('tìm đúng vị trí %s sau emoji và dừng trước số đo', (phone) => {
    const prefix = '🔧 Gọi ';
    const text = normalizeContactText(prefix + phone + ' 5 cm');
    const spans = findPhoneSpans(text, 'inspection');
    expect(spans).toEqual([[prefix.length, text.length - ' 5 cm'.length]]);
    expect(replaceMergedSpans(text, spans, '•••••')).toBe('🔧 Gọi ••••• 5 cm');
  });

  it('chuẩn hóa cả chữ và số, bỏ ký tự vô hình', () => {
    expect(normalizeContactText('ＡＢ０９１２\u200b３４５６７８')).toBe('AB0912345678');
  });

  it.each(['Móp 12,5 cm từ 2022', 'không lạnh sau hai giờ', '220 V, 50 Hz'])(
    'giữ nguyên %s',
    (text) => {
      expect(findPhoneSpans(text, 'inspection')).toEqual([]);
      expect(findPhoneSpans(text, 'chat')).toEqual([]);
    },
  );

  it('gộp các khoảng giao nhau dù không theo thứ tự, giữ khoảng rời', () => {
    const text = '🔧 0912345678AB và 0901234567';
    const spans = findPhoneSpans(text, 'inspection');
    const start = text.indexOf('5678AB');
    expect(replaceMergedSpans(text, [[start, start + 6], ...spans], '•••••')).toBe(
      '🔧 ••••• và •••••',
    );
  });
});
