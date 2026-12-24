/** Luật thuần của trang cá nhân, hoa hồng và ví (spec market mục 4, 5). Test được bằng jest. */
import type { AffiliateDashboard, MarketItemCard, OrderWallet, Relation } from '@homecare/shared';

export const money = (value: number) => value.toLocaleString('vi-VN') + 'đ';

/** Đồ cũ người giới thiệu nhận 1% giá; đồ mới theo tỷ lệ shop đặt. Làm tròn xuống (mục 5.3). */
export function commissionAmount(
  item: Pick<MarketItemCard, 'price' | 'commissionPercent' | 'ref'>,
): number | null {
  if (item.price === null) return null;
  const percent = item.ref.kind === 'LISTING' ? 1 : item.commissionPercent;
  if (!percent) return null;
  return Math.floor((item.price * percent) / 100);
}

export function commissionLine(
  item: Pick<MarketItemCard, 'price' | 'commissionPercent' | 'ref'>,
): string | null {
  const amount = commissionAmount(item);
  return amount === null ? null : `Bạn nhận khoảng ${money(amount)} mỗi đơn`;
}

const dayMonth = (iso: string) => {
  const at = new Date(iso);
  return `${at.getDate()}/${at.getMonth() + 1}`;
};

/** Shop vừa hạ hoa hồng: nội dung cũ còn hưởng bao nhiêu, tới ngày nào. `null` khi không có lần hạ còn hiệu lực. */
export function keptRateLine({
  item,
  kept,
}: Pick<AffiliateDashboard['items'][number], 'item' | 'kept'>): string | null {
  if (!kept) return null;
  const now = item.commissionPercent
    ? `giảm hoa hồng còn ${item.commissionPercent}%`
    : 'tắt hoa hồng';
  return `Shop đã ${now} từ ${dayMonth(kept.cutAt)}. Nội dung bạn đăng trước đó vẫn hưởng ${kept.percent}% tới ${dayMonth(kept.until)}.`;
}

export function relationLabel(relation: Relation): string {
  if (relation === 'FRIENDS') return 'Bạn bè';
  if (relation === 'FOLLOWING') return 'Đang theo dõi';
  if (relation === 'FOLLOWS_ME') return 'Theo dõi lại';
  return 'Theo dõi';
}

export const isFollowing = (relation: Relation) =>
  relation === 'FOLLOWING' || relation === 'FRIENDS';

/** Khoản có thể nhận (đã trả được + đang chờ) của một ví, để biết có khoản mới hay chưa. */
export const walletTotal = (wallet: OrderWallet) =>
  wallet.sales.available +
  wallet.sales.pending +
  wallet.commission.available +
  wallet.commission.pending;

/** Điểm đánh giá một chữ số lẻ, dấu phẩy kiểu Việt: 4,8. */
export const ratingText = (value: number) => value.toFixed(1).replace('.', ',');

export function compactCount(value: number): string {
  if (value < 1000) return String(value);
  const [unit, divisor] = value < 1_000_000 ? ['N', 1000] : ['Tr', 1_000_000];
  return (Math.floor((value / (divisor as number)) * 10) / 10).toString().replace('.', ',') + unit;
}
