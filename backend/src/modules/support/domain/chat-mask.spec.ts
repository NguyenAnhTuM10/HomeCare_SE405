import { LINK_PLACEHOLDER, PHONE_PLACEHOLDER, maskContactInfo } from './chat-mask';

describe('maskContactInfo', () => {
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
});
