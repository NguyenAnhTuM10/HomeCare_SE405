/** Loại món đọc từ tên: các món cùng thứ phải ra một loại, khác thứ thì không lẫn dù cùng nhóm hàng. */
import type { HomeCategory } from '@homecare/shared';
import { itemType } from './item-type';

it.each<[string, HomeCategory, string]>([
  ['Nồi gang tráng men 24 cm', 'KITCHEN', 'nồi'],
  ['Nồi cơm điện 1,8 lít', 'KITCHEN', 'nồi'],
  ['Bộ nồi inox 3 món', 'KITCHEN', 'nồi'],
  ['Chảo chống dính vân đá 28 cm', 'KITCHEN', 'chảo'],
  ['Bộ dao thép 5 món kèm hộp', 'KITCHEN', 'dao'],
  ['Ghế bành nhung vàng', 'FURNITURE', 'ghế'],
  ['Cặp ghế ăn bọc nệm', 'FURNITURE', 'ghế'],
  ['Sofa nỉ hai chỗ màu xanh', 'FURNITURE', 'sofa'],
  ['Robot hút bụi lau nhà Lumi R2', 'SMALL_ELECTRIC', 'hút bụi'],
  ['Máy hút bụi cầm tay Lumi V1', 'SMALL_ELECTRIC', 'hút bụi'],
  ['Máy lọc không khí Lumi A3', 'SMALL_ELECTRIC', 'máy lọc'],
  ['Bộ cây lau nhà tự vắt kèm xô', 'CLEANING', 'cây lau'],
  ['Chậu cây mini đặt bệ cửa sổ', 'DECOR', 'cây'],
  ['Cây đa búp đỏ chậu trắng', 'DECOR', 'cây'],
  ['Hộp 100 khăn lau bếp dùng nhiều lần', 'CLEANING', 'khăn'],
  ['Samsung RT38', 'FRIDGE', 'FRIDGE'],
])('%s', (title, category, type) => {
  expect(itemType(title, category)).toBe(type);
});
