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

  // §6.5: thà che nhầm còn hơn lộ; chỉ chừa lại ngày đủ dd/mm/yyyy đi liền giờ hoặc đứng một mình.
  it.each([
    ['Ngày 09/12/2024 09 12 34 56 78', 'Ngày •••••'],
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

  // §6.5: các ca ngày giả làm số, giờ sau ngày, và nhiều số đứng liền nhau.
  it.each([
    ['Ngày 09/12/2024 0912345678', 'Ngày 09/12/2024 •••••'],
    ['Ngày 09/12/2024 09 12 ba bốn năm sáu bảy tám', 'Ngày •••••'],
    ['Thay ngày 09/12/2024', 'Thay ngày 09/12/2024'],
    ['Gọi 09 12/03/2024', 'Gọi •••••'],
    ['Gọi 09/12/2024 năm sáu', 'Gọi •••••'],
    ['Gọi 09.12.1987 65:30', 'Gọi •••••:30'],
  ])('§6.5 thà che nhầm còn hơn lộ: %s', (input, expected) => {
    const spans = findPhoneSpans(input, 'inspection');
    expect(replaceMergedSpans(input, spans, '•••••')).toBe(expected);
  });

  it('§6.5 hai số đứng liền đều bị che', () => {
    const text = 'Gọi 0912345678 0987654321';
    const masked = replaceMergedSpans(text, findPhoneSpans(text, 'inspection'), '•••••');
    expect(masked).not.toMatch(/\d/);
    expect(masked.startsWith('Gọi •••••')).toBe(true);
  });

  it.each(['chat', 'inspection'] as const)(
    '§6.5 %s trả mọi khoảng chồng nhau, tăng dần theo đầu',
    (policy) => {
      // Cả "09 08 12 34 56" lẫn "08 12 34 56 78" đều là số hợp lệ.
      const text = '09 08 12 34 56 78';
      expect(findPhoneSpans(text, policy)).toEqual([
        [0, text.length - ' 78'.length],
        [3, text.length],
      ]);
    },
  );

  // Số ngăn bằng dấu nào cũng phải thấy, ở cả phiếu công khai lẫn chat với KTV.
  describe.each(['inspection', 'chat'] as const)('dấu ngăn trong số (%s)', (policy) => {
    it.each([
      ',',
      '•',
      '·',
      '–',
      '/',
      '|',
      '~',
      '*',
      ':',
      ' : ',
      ', ',
      ' - ',
      '\u0301',
      '\u0001',
      '\u007f',
      '\ue000',
    ])('§6.5 dấu %j', (mark) => {
      const input = `Gọi 0912${mark}345${mark}678 nhé`;
      expect(replaceMergedSpans(input, findPhoneSpans(input, policy), '#')).toBe('Gọi # nhé');
    });

    it.each(['09:12:34:56:78', '09:12 345 678', '0912 3:45 678', '09:12 34 56 78'])(
      '§6.5 %s chỉ giống giờ ở một phần nên vẫn là số',
      (phone) => {
        const input = `Gọi ${phone} nhé`;
        expect(replaceMergedSpans(input, findPhoneSpans(input, policy), '#')).toBe('Gọi # nhé');
      },
    );

    it.each([
      'Làm từ 08:30 - 17:30, nghỉ 12:00',
      'Ca 08:30 17:30 12:00',
      'Giá 850.000, 350.000 hoặc 1.200.000 đ',
      'Còn 0,5 cm, cao 85,5 cm',
    ])('giữ nguyên %s', (text) => {
      expect(findPhoneSpans(text, policy)).toEqual([]);
    });
  });

  it('TEC-3: chat với KTV không được hưởng ngoại lệ ngày kèm giờ', () => {
    const input = 'Gọi 09.12.2024 12:30';
    expect(replaceMergedSpans(input, findPhoneSpans(input, 'chat'), '#')).toBe('Gọi #:30');
  });

  // Ngoại lệ giờ chỉ dành cho ngày hợp lệ và giờ hợp lệ.
  it.each(['Thay 09/12/2024 0:00', 'Thay 09/12/2024 23:59', 'Thay 09-12-1999 9:05'])(
    '§6.5 giữ nguyên ngày kèm giờ hợp lệ: %s',
    (text) => {
      expect(findPhoneSpans(text, 'inspection')).toEqual([]);
    },
  );

  it.each([
    ['tháng 13', 'Gọi 09/13/2024 12:30', 'Gọi •••••:30'],
    ['tháng 0', 'Gọi 09/00/2024 12:30', 'Gọi •••••'],
    ['năm 21xx', 'Gọi 09/12/2124 12:30', 'Gọi •••••:30'],
    ['năm 18xx', 'Gọi 09/12/1824 12:30', 'Gọi •••••:30'],
    ['giờ 24', 'Gọi 09/12/2024 24:00', 'Gọi •••••:00'],
    ['phút 60', 'Gọi 09/12/2024 12:60', 'Gọi •••••:60'],
    ['hai dấu khác nhau', 'Gọi 09/12-2024 12:30', 'Gọi •••••:30'],
    ['ba chữ số phút', 'Gọi 09/12/2024 12:300', 'Gọi •••••:300'],
  ])('§6.5 %s không được hưởng ngoại lệ giờ', (_name, input, expected) => {
    const spans = findPhoneSpans(input, 'inspection');
    expect(replaceMergedSpans(input, spans, '•••••')).toBe(expected);
  });

  it.each([
    ['inspection', [' ', '.', '-', '/']],
    ['chat', [' ', '.', '-']],
  ] as const)(
    '§6.5 quét mọi cách ngắt số, policy %s không để lộ chữ số nào',
    (policy, separators) => {
      const leaked: string[] = [];
      for (const phone of ['0912345678', '0987654321', '02838221234', '84912345678'])
        for (const separator of separators)
          for (let cuts = 0; cuts < 1 << (phone.length - 1); cuts++) {
            let written = phone[0];
            for (let i = 1; i < phone.length; i++)
              written += (cuts & (1 << (i - 1)) ? separator : '') + phone[i];
            const text = 'Gọi ' + written;
            const masked = replaceMergedSpans(text, findPhoneSpans(text, policy), '•••••');
            if (masked !== 'Gọi •••••') leaked.push(written);
          }
      expect(leaked.slice(0, 5)).toEqual([]);
    },
    2_000,
  );

  it('§6.5 bỏ mọi ký tự định dạng (Cf) của Unicode, không chỉ các mẫu liệt kê', () => {
    const left: string[] = [];
    for (let code = 0; code <= 0xe007f; code++) {
      const mark = String.fromCodePoint(code);
      if (/\p{Cf}/u.test(mark) && normalizeContactText(`09${mark}12`) !== '0912')
        left.push(code.toString(16));
    }
    expect(left).toEqual([]);
  });

  it('§6.5 chuẩn hóa lại sau khi bỏ ký tự vô hình', () => {
    const text = normalizeContactText('kho\u200E\u0302ng chín một hai ba bốn năm sáu bảy tám');
    expect(text).toBe('không chín một hai ba bốn năm sáu bảy tám');
    expect(replaceMergedSpans(text, findPhoneSpans(text, 'inspection'), '•••••')).toBe('•••••');
  });
});
