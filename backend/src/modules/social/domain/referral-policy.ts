/** Luật tính công giới thiệu (docs/specs/market.md): lượt bấm cuối trong 7 ngày, tỷ lệ chốt lúc bấm. */
import { isCreator, type MarketItemCard } from '@homecare/shared';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** Đồ cũ luôn 1%, trích từ phí sàn; đồ mới theo tỷ lệ shop đặt cho từng sản phẩm. */
const USED_RATE_PERCENT = 1;

export const attributionWindow = (now: Date) => ({
  from: new Date(now.getTime() - WEEK_MS),
  to: now,
});

export interface ReferralClickFacts {
  card: MarketItemCard;
  ownerId: string | null;
  buyerId: string;
  referrerId: string;
  followers: number;
  referrerLocked: boolean;
}

/**
 * Tỷ lệ hoa hồng của lượt bấm, hoặc `null` khi lượt này không được tính. Bài của người chưa đủ theo dõi vẫn gắn món
 * được, chỉ không phải liên kết có hoa hồng.
 */
export function commissionRate(click: ReferralClickFacts): number | null {
  const { card, ownerId, buyerId, referrerId } = click;
  if (!isCreator(click.followers) || click.referrerLocked) return null;
  if (referrerId === buyerId || referrerId === ownerId || ownerId === buyerId) return null;
  if (card.availability === 'UNAVAILABLE' || !card.commissionPercent) return null;
  return card.ref.kind === 'LISTING' ? USED_RATE_PERCENT : card.commissionPercent;
}
