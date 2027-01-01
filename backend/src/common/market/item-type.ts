/**
 * Loại món cụ thể đọc từ tên: "Nồi gang tráng men 24 cm" là nồi, "Cặp ghế ăn bọc nệm" là ghế. Hẹp hơn nhóm hàng
 * ("đồ bếp" gồm cả nồi, dao, chén), để gợi ý đúng thứ người mua đang tìm. Luật chữ, không cần khai thêm trường nào.
 */
import { isInspectedCategory, type HomeCategory } from '@homecare/shared';

/** Cùng một thứ nhưng tên bắt đầu khác nhau. */
const SAME: [RegExp, string][] = [
  [/hút bụi/u, 'hút bụi'],
  [/cây lau|chổi lau/u, 'cây lau'],
  [/^(?:chậu |bộ )?(?:\d+ )?(?:chậu )?cây /u, 'cây'],
  [/^(?:bộ )?(?:xoong|nồi)/u, 'nồi'],
  [/^(?:ghế )?(?:sofa|sô pha)/u, 'sofa'],
];
/** Từ đứng trước tên món, chỉ nói số lượng hay cách đóng gói. */
const LEADING =
  /^(?:(?:bộ|cặp|đôi|hộp|chai|túi|gói|cái|chiếc|combo|set|một|hai|ba|bốn|năm|\d+)\s+)+/u;
/** Đứng một mình thì quá rộng: "máy lọc" khác "máy sấy", "tủ giày" khác "tủ quần áo". */
const NEEDS_TWO = new Set(['máy', 'tủ', 'nước', 'bình', 'đồ']);

export function itemType(title: string, category: HomeCategory): string {
  // Máy giặt, tủ lạnh, máy lạnh: nhóm hàng đã đúng bằng loại món, mà tên tin đồ cũ chỉ có hãng và model.
  if (isInspectedCategory(category)) return category;
  const text = title.normalize('NFC').toLocaleLowerCase('vi').trim();
  const same = SAME.find(([pattern]) => pattern.test(text));
  if (same) return same[1];
  const [first = '', second = ''] = text.replace(LEADING, '').split(/\s+/u);
  return NEEDS_TWO.has(first) ? `${first} ${second}` : first;
}
