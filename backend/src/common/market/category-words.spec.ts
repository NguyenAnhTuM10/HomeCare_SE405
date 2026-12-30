/** Đoán loại hàng từ chữ: đúng loại chính, và không gán bừa cho bài không nói về đồ đạc. */
import { categoryOfText } from './category-words';

it.each([
  ['Máy giặt nhà mình lúc vắt rung như muốn đi ra khỏi phòng', 'WASHER'],
  ['Khoai lang chiên giòn trong nồi, mặt bếp vẫn sạch', 'KITCHEN'],
  ['5 loại cây khó chết cho nhà ít nắng, chậu nhỏ cũng được', 'DECOR'],
  ['Nhà mình dùng cây lau vắt sẵn', 'CLEANING'],
  ['Máy hút bụi nào êm?', 'SMALL_ELECTRIC'],
  ['Một ngày của Mướp: canh cửa bếp, rồi nằm nghỉ như vừa làm việc nặng lắm.', null],
  ['Đi xem ba kiểu sofa trước khi mua, ngồi thử ít nhất 10 phút rồi mới quyết nha.', 'FURNITURE'],
  ['Hôm nay hai đứa nhỏ ngoan quá', null],
])('%s', (text, category) => {
  expect(categoryOfText(text)).toBe(category);
});
