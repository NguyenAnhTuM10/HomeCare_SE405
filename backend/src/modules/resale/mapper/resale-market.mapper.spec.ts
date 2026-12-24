// Test unit lớp mapper: kiểm ghi chú công khai để tránh lộ dữ liệu cá nhân (§6.5).
import { publicDescription, publicNote } from './resale-market.mapper';

// §6.5: mỗi ký tự vô hình một ca riêng, để chỉ bỏ vài ký tự là đỏ.
const INVISIBLE = [
  0x00ad, 0x034f, 0x061c, 0x115f, 0x1160, 0x180e, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x202a,
  0x202b, 0x202c, 0x202d, 0x202e, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x2066, 0x2069, 0x3164,
  0xfeff, 0xe0001,
].map((code) => [
  'U+' + code.toString(16).toUpperCase().padStart(4, '0'),
  String.fromCodePoint(code),
]);

describe('publicNote', () => {
  const masked = (note: string) =>
    publicNote({ code: 'condition.door', answer: 'DEFECT', note }, null);

  it.each(INVISIBLE)('§6.5 ký tự vô hình %s không làm lọt số', (_name, mark) => {
    expect(masked(`Gọi 0912${mark}345${mark}678 nhé`)).toBe('Gọi ••••• nhé');
  });

  it('§6.5 phím số dạng emoji vẫn bị che, emoji thường giữ nguyên', () => {
    const keycaps = [...'0912345678'].map((digit) => digit + '\uFE0F\u20E3').join('');
    expect(masked(`Gọi ${keycaps} \u2764\uFE0F`)).toBe('Gọi ••••• \u2764\uFE0F');
  });

  it.each([
    ['Ngày 09/12/2024 09 12 34 56 78', 'Ngày •••••'],
    ['Ngày 09-12-2024 0912345678', 'Ngày 09-12-2024 •••••'],
  ])('§6.5 ngày tháng không nuốt đầu số: %s', (note, expected) => {
    expect(masked(note)).toBe(expected);
  });

  it.each([
    '0901/234/567',
    '０９１２３４５６７８',
    '0912\u200b345678',
    'không chín một hai ba bốn năm sáu bảy tám',
  ])('che %s và giữ nguyên mô tả kỹ thuật', (phone) => {
    const note = 'Móp 12,5 cm từ 2022, không lạnh sau hai giờ. 220 V, 50 Hz. Gọi ' + phone;
    expect(publicNote({ code: 'operation.cooling', answer: 'DEFECT', note }, null)).toBe(
      'Móp 12,5 cm từ 2022, không lạnh sau hai giờ. 220 V, 50 Hz. Gọi •••••',
    );
  });

  it.each([
    ['ＡＢ０９１２３４５６７８', 'AB0912'],
    ['０９１２３４５６７８', '１２３４５'],
    ['０９１２３４５６７８ＡＢ', '５６７８ＡＢ'],
  ])('chỉ che một lần khi serial chồng số toàn khổ %s', (value, serial) => {
    const note = '🔧 Tem ' + value + ', gọi 0901/234/567 5 cm.';
    expect(publicNote({ code: 'condition.body', answer: 'DEFECT', note }, serial)).toBe(
      '🔧 Tem •••••, gọi ••••• 5 cm.',
    );
  });

  it.each([
    '0912345678',
    '0912 345 678',
    '+84.912.345.678',
    '0283-822-1234',
    '(028) 3822 1234',
    '0912–345–678',
    '84912345678',
    '0084 912 345 678',
    '+84 (0)912 345 678',
    '+840912345678',
    '840912345678',
    '00840912345678',
    '+8402838221234',
  ])('che số %s khi phiếu không có serial và giữ số đo, năm', (phone) => {
    const note = `Móp 12,5 cm từ 2022. Liên hệ ${phone}.`;
    expect(publicNote({ code: 'condition.door', answer: 'DEFECT', note }, null)).toBe(
      'Móp 12,5 cm từ 2022. Liên hệ •••••.',
    );
  });

  it('giữ số đo đứng ngay sau số di động', () => {
    const note = 'Liên hệ 0912345678 5 cm là chiều rộng vết móp.';
    expect(publicNote({ code: 'condition.door', answer: 'DEFECT', note }, null)).toBe(
      'Liên hệ ••••• 5 cm là chiều rộng vết móp.',
    );
  });

  it('che trọn serial có dãy số giống số điện thoại', () => {
    const note = 'Tem ghi WMK0123456789XZ, vỏ móp.';
    expect(publicNote({ code: 'condition.body', answer: 'DEFECT', note }, 'WMK0123456789XZ')).toBe(
      'Tem ghi •••••, vỏ móp.',
    );
  });

  it.each([
    ['Gọi 0912345678 nhé', '12345', 'Gọi ••••• nhé'],
    ['Gọi 0912345678AB nhé', '5678AB', 'Gọi ••••• nhé'],
    ['Tem 12345, gọi 0912345678', '12345', 'Tem •••••, gọi •••••'],
  ])('che trọn khi serial và số điện thoại chồng lên nhau: %s', (note, serial, expected) => {
    expect(publicNote({ code: 'condition.body', answer: 'DEFECT', note }, serial)).toBe(expected);
  });

  it('che serial viết rời và mọi số điện thoại trong cùng ghi chú', () => {
    const note = 'Tem 3 0 1 k w. Liên hệ 0912 345 678 hoặc +84-912-345-678.';
    expect(publicNote({ code: 'condition.body', answer: 'DEFECT', note }, '301-KW')).toBe(
      'Tem •••••. Liên hệ ••••• hoặc •••••.',
    );
  });

  it.each(['identity.serial', 'papers.warranty'])('ẩn toàn bộ ghi chú mục %s', (code) => {
    expect(publicNote({ code, answer: 'OK', note: 'Đã kiểm tra' }, null)).toBeNull();
  });

  it.each([
    ['Ngày 09/12/2024 0912345678', 'Ngày 09/12/2024 •••••'],
    ['Thay 09/12/2024 12:30', 'Thay 09/12/2024 12:30'],
    ['Thay ngày 09/12/2024', 'Thay ngày 09/12/2024'],
    ['Gọi 09.12.1987 65', 'Gọi •••••'],
    ['Gọi 09 12/03/2024', 'Gọi •••••'],
    ['Gọi 09/12/2024 năm sáu', 'Gọi •••••'],
    ['Gọi 09.12.1987 65:30', 'Gọi •••••:30'],
    ['Gọi kho\u200E\u0302ng chín một hai ba bốn năm sáu bảy tám', 'Gọi •••••'],
  ])('§6.5 ghi chú công khai thà che nhầm còn hơn lộ: %s', (note, expected) => {
    expect(masked(note)).toBe(expected);
  });

  it.each([
    ['Gọi 09/12/2024 56 1234AB', '1234AB'],
    ['Gọi 0912345678 0987654321', null],
  ])('§6.5 không còn chữ số của số điện thoại hay serial: %s', (note, serial) => {
    const result = publicNote({ code: 'condition.door', answer: 'DEFECT', note }, serial);
    expect(result).not.toMatch(/\d/);
    expect(result).toContain('Gọi •••••');
  });
});

// §6.5: mô tả người bán gõ tự do, người mua chỉ nhận bản đã che số điện thoại và serial trên phiếu.
describe('publicDescription', () => {
  it('che số điện thoại và serial, giữ nguyên phần còn lại và xuống dòng', () => {
    expect(
      publicDescription('Bán vì chuyển nhà.\nGọi 0912 345 678, tem 301-KW, tặng chân đế', '301KW'),
    ).toBe('Bán vì chuyển nhà.\nGọi •••••, tem •••••, tặng chân đế');
  });

  it.each([null, ''])('không có mô tả (%j) thì trả null', (value) => {
    expect(publicDescription(value, '301KW')).toBeNull();
  });
});
