/** Luật tính công giới thiệu (docs/specs/market.md): lượt bấm cuối trong 7 ngày, tỷ lệ chốt lúc bấm. */
import { isCreator, type MarketItemCard } from '@homecare/shared';
import { promotedPercent, type CommissionCut } from '../../../common/market/commission';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export const attributionWindow = (now: Date) => ({
  from: new Date(now.getTime() - WEEK_MS),
  to: now,
});

export interface ReferralClickFacts {
  card: MarketItemCard;
  ownerId: string | null;
  commissionCuts: CommissionCut[];
  /** Lúc bài được đăng hoặc món được đưa vào Trưng bày. */
  promotedSince: Date;
  now: Date;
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
  if (card.availability === 'UNAVAILABLE') return null;
  const { commissionCuts, promotedSince, now } = click;
  return promotedPercent(card.commissionPercent ?? 0, commissionCuts, promotedSince, now) || null;
}
