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

/** Shop đã hạ hoa hồng: nội dung cũ của tôi còn hưởng bao nhiêu, tới ngày nào. `null` khi theo mức hiện tại. */
export function keptRateLine({
  item,
  kept,
}: Pick<AffiliateDashboard['items'][number], 'item' | 'kept'>): string | null {
  if (!kept) return null;
  const current = item.commissionPercent
    ? `shop nay trả ${item.commissionPercent}%`
    : 'shop đã tắt hoa hồng';
  return `Nội dung bạn đăng trước ${dayMonth(kept.cutAt)} vẫn hưởng ${kept.percent}% tới ${dayMonth(kept.until)}, dù ${current}.`;
}

export function relationLabel(relation: Relation): string {
  if (relation === 'FRIENDS') return 'Bạn bè';
  if (relation === 'FOLLOWING') return 'Đang theo dõi';
  if (relation === 'FOLLOWS_ME') return 'Theo dõi lại';
  return 'Theo dõi';
}

export const isFollowing = (relation: Relation) =>
  relation === 'FOLLOWING' || relation === 'FRIENDS';

/** Tiền đã về cộng tiền đang chờ, để biết có khoản mới hay chưa. */
export const walletTotal = (wallet: OrderWallet) =>
  wallet.available + wallet.sales.pending + wallet.commission.pending;

/** Đầu màn Ví. Số dư âm là phí trả hàng người bán chưa bù đủ: nói thẳng số nợ và cách bù (wallet.md mục 3). */
export function walletHead(available: number) {
  return available < 0
    ? {
        amount: -available,
        label: 'Bạn đang nợ HomeCare',
        hint: 'Là phí giao hàng hai chiều của đơn bị trả do lỗi người bán. Tiền bán lần sau tự trừ vào khoản này. Chưa bù đủ thì chưa đăng thêm món mới được.',
      }
    : { amount: available, label: 'Số dư rút được', hint: null };
}

/** Dòng Ví ở trang Bán hàng. */
export function salesLine({ available, sales }: Pick<OrderWallet, 'available' | 'sales'>): string {
  const held = `Đang giữ ${money(sales.pending)}`;
  if (available < 0) return `Đang nợ ${money(-available)} phí trả hàng · ${held}`;
  if (sales.available < 0)
    return `Tiền bán âm ${money(-sales.available)} vì phí trả hàng, chưa đăng thêm món được · ${held}`;
  return `Đã về ${money(sales.available)} · ${held}`;
}

/** Điểm đánh giá một chữ số lẻ, dấu phẩy kiểu Việt: 4,8. */
export const ratingText = (value: number) => value.toFixed(1).replace('.', ',');

export function compactCount(value: number): string {
  if (value < 1000) return String(value);
  const [unit, divisor] = value < 1_000_000 ? ['N', 1000] : ['Tr', 1_000_000];
  return (Math.floor((value / (divisor as number)) * 10) / 10).toString().replace('.', ',') + unit;
}
