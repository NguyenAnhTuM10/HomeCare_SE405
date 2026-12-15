import type { RepairProposal } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
export function priceRepair(
  rows: RepairProposal['lines'],
  items: { code: string; title: string; minimum: number; maximum: number }[],
  base: number,
) {
  const lines = rows.map(({ code, price }) => {
    const item = items.find((i) => i.code === code);
    if (!item || price < item.minimum || price > item.maximum)
      throw AppException.conflict(
        'BOOKING_GUARD_FAILED',
        'Hạng mục không hợp lệ hoặc giá ngoài khung',
      );
    return { code, price, title: item.title };
  });
  const amount = lines.reduce((sum, line) => sum + line.price, 0);
  if (base + amount > 2147483647)
    throw AppException.conflict('BOOKING_GUARD_FAILED', 'Tổng tiền vượt giới hạn');
  return { lines, amount, total: base + amount };
}
