/**
 * Unit test của bộ tìm số dùng chung. Phiếu công khai (§6.5) cần cùng vị trí
 * sau chuẩn hóa để gộp vùng che số điện thoại với serial.
 */
import { findPhoneSpans, normalizeContactText, replaceMergedSpans } from './phone-spans';

describe('phone spans', () => {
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
