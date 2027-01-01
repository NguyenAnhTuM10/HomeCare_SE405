/** Bộ lọc nội dung: chặn đúng, không chặn nhầm từ tiếng Việt gần giống, và không chậm với chuỗi cố ý gây khó. */
import { assertContentAllowed, checkContent } from './content-check';

describe('checkContent', () => {
  it.each([
    'Máy lạnh nhà mình chảy nước, ai biết cách sửa không?',
    'Các bạn dọn nhà buổi sáng hay buổi tối, tủ lớn quá khó dịch',
    'Bàn gỗ óc chó và súng bắn keo dùng rất tốt',
    'Bán đồ chó mèo, chuồng và khay cát còn mới',
    'Đủ má, đủ mẹ, đủ con cùng dọn nhà ngày Tết',
    'Kệ cao 1.5m, giá 350.000đ, mua ở Q.7 tp.hcm',
    'Tẩy trang xong lông mày vẫn đẹp, soi gương đèn LED rất rõ',
    'Nhà mẹ mình có con chó hay nằm cạnh tủ lạnh',
    'Bố mẹ và cả nhà cùng dọn, con điện thoại cho thợ',
    'Thờ tổ nghề mộc, tổ sư nghề mộc phù hộ',
    'Lau xong sàn bóng, may qua khong bi truot, cho de di',
    'A B C là ba bước dọn bếp',
    'Đẹp quá!!!!!!!! hahaha ----------------------',
  ])('cho đăng: %s', (text) => {
    expect(checkContent(text)).toEqual({ verdict: 'ALLOW', flags: [] });
  });

  it.each([
    ['địt mẹ thợ gì làm ẩu', 'PROFANITY'],
    ['ĐỊT MẸ thợ', 'PROFANITY'],
    ['l.ồ.n gì thế này', 'PROFANITY'],
    ['đ ị t m ẹ nhà nó', 'PROFANITY'],
    ['đị\u200bt mẹ nhà nó', 'PROFANITY'],
    ['Chơi nổ hũ nhận thưởng ngay', 'GAMBLING'],
    ['Nhận làm giấy tờ giả giao tận nơi', 'BANNED_GOODS'],
    ['Tổ cha nhà mày', 'PROFANITY'],
    ['to cha nha may', 'PROFANITY'],
    ['to cha nha may 😡', 'PROFANITY'],
    ['Thợ này làm chậm quá. to cha nha may', 'PROFANITY'],
    ['Mua bên Shopee rẻ hơn nhiều', 'PLATFORM'],
    ['ib z.a.l.o mình nhé', 'PLATFORM'],
    ['Xem thêm trên face book, fb của shop', 'PLATFORM'],
    ['Đăng bên Chợ Tốt rồi', 'PLATFORM'],
    ['Việc nhẹ lương cao tại nhà', 'SCAM'],
  ])('từ chối: %s', (text, flag) => {
    expect(checkContent(text)).toEqual({ verdict: 'BLOCK', flags: [flag] });
  });

  it.each([
    ['Thợ làm ẩu vcllll', 'PROFANITY'],
    ['Shop này làm ăn láo', 'PROFANITY'],
    ['shop nay lam an lao', 'PROFANITY'],
    ['Đúng là thằng ngu mới mua', 'PROFANITY'],
    ['Kệ mẹ mày', 'PROFANITY'],
    ['Lũ lừa đảo', 'PROFANITY'],
    ['Qua app khác mua cho rẻ', 'LINK'],
    ['Coi chừng nhận phải tiền giả khi bán đồ nha mọi người', 'BANNED_GOODS'],
    ['Đi bán hàng gặp tiền giả thì làm sao', 'BANNED_GOODS'],
    ['Mua ở https://vi-du.example/abc', 'LINK'],
    ['Vào shopcuatoi.com xem nhé', 'LINK'],
    ['Vào login.evil.com xem nhé', 'LINK'],
    ['Vào a.b.evil.vn xem nhé', 'LINK'],
    ['Thợ tệ thật… lam an lao 😤', 'PROFANITY'],
    ['mua mua mua mua mua mua mua mua mua mua ngay đi', 'SPAM'],
  ])('giữ lại chờ duyệt: %s', (text, flag) => {
    expect(checkContent(text)).toEqual({ verdict: 'REVIEW', flags: [flag] });
  });

  it('không ghép hai câu không dấu thành một cụm cấm', () => {
    expect(checkContent('Nha minh rat to\ncha minh xay').verdict).toBe('ALLOW');
  });

  it('nêu lý do cho người viết khi từ chối', () => {
    expect(() => assertContentAllowed('Tiêu đề thường', 'gái gọi')).toThrow(/nội dung người lớn/);
  });

  it('không treo với chuỗi dài cố ý gây khó', () => {
    const started = Date.now();
    for (const piece of ['đ', 'a.b-', 'to ', 'l.', 'v c ', 'a-', 'bán ', 'l*ồ_'])
      checkContent(piece.repeat(Math.floor(2100 / piece.length)));
    expect(Date.now() - started).toBeLessThan(500);
  });
});
