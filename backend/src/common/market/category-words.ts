/**
 * Đoán một đoạn chữ nói về loại hàng nào, để nối Cộng đồng với Chợ: ai hay đọc bài về cây cảnh thì Chợ gợi ý đồ trang
 * trí, ai hay xem nồi chảo thì bảng tin đưa bài bếp núc lên. Luật từ khóa, không gọi dịch vụ ngoài.
 */
import type { HomeCategory } from '@homecare/shared';

/** Xếp từ cụ thể tới chung: "máy hút bụi" phải thuộc đồ điện trước khi chữ "lau" kéo sang vệ sinh. */
const WORDS: [HomeCategory, string[]][] = [
  ['WASHER', ['máy giặt', 'lồng giặt', 'máy sấy quần áo']],
  ['FRIDGE', ['tủ lạnh', 'tủ đông', 'ngăn đá']],
  ['AIRCON', ['máy lạnh', 'điều hòa', 'điều hoà']],
  [
    'SMALL_ELECTRIC',
    ['hút bụi', 'robot', 'quạt', 'ấm siêu tốc', 'lọc không khí', 'bàn ủi', 'máy sấy'],
  ],
  [
    'KITCHEN',
    ['bếp', 'nồi', 'chảo', 'dao', 'gia vị', 'nấu', 'chiên', 'chén', 'muỗng', 'thực phẩm', 'món ăn'],
  ],
  ['DECOR', ['cây', 'đèn', 'thảm', 'rèm', 'tranh', 'gương', 'trang trí', 'chậu']],
  ['FURNITURE', ['sofa', 'bàn làm việc', 'ghế', 'kệ', 'giường', 'tủ quần áo', 'nội thất']],
  [
    'CLEANING',
    ['lau', 'dọn', 'giặt', 'ố', 'vết bẩn', 'tẩy', 'nước lau sàn', 'cây lau', 'khăn', 'phơi'],
  ],
];
const SHORT = 60;
const patterns = WORDS.map(
  ([category, words]) =>
    [
      category,
      new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join('|')})(?![\\p{L}\\p{N}])`, 'gu'),
    ] as const,
);

/** Loại được nhắc nhiều nhất; bằng nhau thì lấy loại cụ thể hơn. `null` khi không nói về đồ đạc. */
export function categoryOfText(...parts: (string | null | undefined)[]): HomeCategory | null {
  // "cây lau" là đồ vệ sinh, không phải cây cảnh.
  const text = parts
    .filter(Boolean)
    .join('\n')
    .normalize('NFC')
    .toLocaleLowerCase('vi')
    .replace(/cây lau/gu, 'lau');
  let best: HomeCategory | null = null;
  let most = 0;
  for (const [category, pattern] of patterns) {
    // Cụm hai chữ hay từ riêng của một loại ("máy giặt", "sofa") chắc hơn chữ ngắn hay dùng ("dọn", "bếp").
    const count = (text.match(pattern) ?? []).reduce(
      (sum, word) => sum + (word.length >= 4 ? 2 : 1),
      0,
    );
    if (count > most) [best, most] = [category, count];
  }
  // Bài dài chỉ lỡ nhắc một chữ thì chưa phải nói về loại hàng đó.
  return most >= 2 || text.length < SHORT ? best : null;
}
