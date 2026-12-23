import { LINK_PLACEHOLDER, PHONE_PLACEHOLDER, maskContactInfo } from './chat-mask';

// §6.5: mỗi ký tự vô hình một ca riêng, để chỉ bỏ vài ký tự là đỏ.
const INVISIBLE = [
  0x00ad, 0x034f, 0x061c, 0x115f, 0x1160, 0x180e, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x202a,
  0x202b, 0x202c, 0x202d, 0x202e, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x2066, 0x2069, 0x3164,
  0xfeff, 0xe0001,
].map((code) => [
  'U+' + code.toString(16).toUpperCase().padStart(4, '0'),
  String.fromCodePoint(code),
]);

describe('maskContactInfo', () => {
  it.each(INVISIBLE)('TEC-3: ký tự vô hình %s không làm lọt số', (_name, mark) => {
    expect(maskContactInfo(`gọi 0912${mark}345${mark}678 nhé`)).toEqual({
      text: `gọi ${PHONE_PLACEHOLDER} nhé`,
      kinds: ['PHONE'],
    });
  });

  it('TEC-3: phím số dạng emoji không làm lọt số, emoji thường giữ nguyên', () => {
    const keycaps = [...'0912345678'].map((digit) => digit + '\uFE0F\u20E3').join('');
    expect(maskContactInfo(`gọi ${keycaps} \u2764\uFE0F`).text).toBe(
      `gọi ${PHONE_PLACEHOLDER} \u2764\uFE0F`,
    );
  });

  it.each([
    '0912345678',
    'gọi em 0912.345.678 nhé',
    'sđt 0912 345 678',
    '0 9 1 2 3 4 5 6 7 8',
    '+84 912 345 678',
    '84912345678',
    '(028) 3822 1234',
    'sdt0912345678nhe',
    'không chín một hai ba bốn năm sáu bảy tám',
    'Không Chín Một Hai Ba Bốn Năm Sáu Bảy Tám',
    '0 chín 12 345 678',
    'tám tư chín một hai ba bốn năm sáu bảy tám',
    '０９１２３４５６７８',
    '0912​345​678',
  ])('hides the phone number in %j', (input) => {
    const { text, kinds } = maskContactInfo(input);

    expect(kinds).toEqual(['PHONE']);
    expect(text).toContain(PHONE_PLACEHOLDER);
    expect(text).not.toMatch(/\d{3}/);
  });

  it.each([
    'zalo.me/0912345678',
    'https://www.facebook.com/abc.def',
    'fb . com/abc',
    'FACEBOOK.COM/abc',
    'm.me/abc',
    't.me/abc',
    'wa.me/84912345678',
    'nhắn qua messenger.com nha',
  ])('hides the link in %j', (input) => {
    const { text, kinds } = maskContactInfo(input);

    expect(kinds).toEqual(['LINK']);
    expect(text).toContain(LINK_PLACEHOLDER);
  });

  it.each([
    'giá 1.500.000đ',
    'tổng 350000 đồng',
    'hẹn 9h30 ngày 05/12/2026',
    'nhà số 12/34 đường 3/2',
    'mã đơn HC-000123',
    'em đến trong 15 phút',
    'không, một lần thôi',
    'có hai ba cái',
    'lỗi E04 trên máy giặt',
    'mình dùng zalo không',
    'anh tư vấn giúp',
    'từ 100000 đến 200000',
    'phòng 1204 tầng 12',
    '10 900 000 000',
    '800 000 000 đồng',
    'xem homecare.com',
    'đt cũ 12345678',
    'notfacebook.com',
  ])('leaves %j unchanged', (input) => {
    expect(maskContactInfo(input)).toEqual({ text: input, kinds: [] });
  });

  it('hides every number and link in one message and keeps the rest', () => {
    const { text, kinds } = maskContactInfo('Gọi 0912345678 hoặc 0987 654 321, zalo.me/abc nhé');

    expect(text).toBe(
      `Gọi ${PHONE_PLACEHOLDER} hoặc ${PHONE_PLACEHOLDER}, ${LINK_PLACEHOLDER} nhé`,
    );
    expect(kinds.sort()).toEqual(['LINK', 'PHONE']);
  });

  it('stops at the end of the number', () => {
    expect(maskContactInfo('0912-345-678 2 lần').text).toBe(`${PHONE_PLACEHOLDER} 2 lần`);
  });

  // §6.5: mỗi vùng gộp (kể cả nhiều khoảng chồng nhau) chỉ thay một lần.
  it.each([
    ['Ngày 09.12.2024 09 12 34 56 78', `Ngày ${PHONE_PLACEHOLDER}`],
    ['Gọi 09 08 12 34 56 78', `Gọi ${PHONE_PLACEHOLDER}`],
    ['Gọi kho\u200E\u0302ng chín một hai ba bốn năm sáu bảy tám', `Gọi ${PHONE_PLACEHOLDER}`],
  ])('TEC-3: không để lộ đuôi số trong %j', (input, expected) => {
    expect(maskContactInfo(input)).toEqual({ text: expected, kinds: ['PHONE'] });
  });

  it('TEC-3: hai số đứng liền đều bị che', () => {
    const { text, kinds } = maskContactInfo('0912345678 0987654321');
    expect(text).toContain(PHONE_PLACEHOLDER);
    expect(text).not.toMatch(/\d/);
    expect(kinds).toEqual(['PHONE']);
  });
});
