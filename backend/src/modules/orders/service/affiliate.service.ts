/** Service tiếp thị liên kết: ghép lượt bấm và Trưng bày (module social) với đơn và hoa hồng (module orders). */
import { Injectable } from '@nestjs/common';
import {
  AFFILIATE_DAYS,
  isCreator,
  itemRefKey,
  type AffiliateDashboard,
  type ItemPromoter,
  type ItemRef,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { cutKeptUntil, keptCut } from '../../../common/market/commission';
import { refOf } from '../../../common/market/item-ref';
import { commissionStats, groupBy } from '../domain/affiliate-stats';
import { MarketItemService, ReferralService, type OwnedCard } from '../ports';
import { CommissionRepository } from '../repository/commission.repository';

const DAY_MS = 86_400_000;
const MAX_ITEMS = 50;
const MAX_PROMOTERS = 20;
const windowStart = () => new Date(Date.now() - AFFILIATE_DAYS * DAY_MS);

type Line = Omit<AffiliateDashboard['items'][number], 'item' | 'kept'> & { ref: ItemRef };

/** Shop đã hạ hoa hồng mà nội dung của người này có từ trước: còn hưởng bao nhiêu, tới khi nào. */
function keptRate({ card, commissionCuts }: OwnedCard, promotedSince: Date | undefined, now: Date) {
  const cut =
    promotedSince && keptCut(card.commissionPercent ?? 0, commissionCuts, promotedSince, now);
  if (!cut) return null;
  return {
    percent: cut.oldPercent,
    cutAt: cut.cutAt.toISOString(),
    until: cutKeptUntil(cut).toISOString(),
  };
}

@Injectable()
export class AffiliateService {
  constructor(
    private readonly commissions: CommissionRepository,
    private readonly referrals: ReferralService,
    private readonly market: MarketItemService,
  ) {}

  /** Chủ món xem ai đang giới thiệu món của mình và họ mang về bao nhiêu đơn. Không phải chủ thì 404. */
  async promoters(userId: string, ref: ItemRef): Promise<ItemPromoter[]> {
    const [entry] = await this.market.owned([ref], userId);
    if (!entry || entry.ownerId !== userId) throw AppException.notFound('Không tìm thấy món này');
    const since = windowStart();
    const rewards = await this.commissions.listCounted({ item: ref }, since);
    const sold = groupBy(rewards, (reward) => reward.referrerId);
    const people = await this.referrals.promoters(ref, userId, since, [...sold.keys()]);
    return people
      .map(({ userId: referrerId, ...promoter }) => {
        const { orders, paid } = commissionStats(sold.get(referrerId) ?? []);
        return { ...promoter, orders, paid };
      })
      .sort((a, b) => b.orders - a.orders || b.clicks - a.clicks || b.postCount - a.postCount)
      .slice(0, MAX_PROMOTERS);
  }

  async dashboard(userId: string): Promise<AffiliateDashboard> {
    const now = new Date();
    const since = windowStart();
    const [social, totals, recent] = await Promise.all([
      this.referrals.summary(userId, since),
      this.commissions.sumByStatus(userId),
      this.commissions.listCounted({ referrerId: userId }, since),
    ]);
    const lines = new Map<string, Line>();
    const lineOf = (ref: ItemRef) => {
      const key = itemRefKey(ref);
      const found = lines.get(key) ?? { ref, showcaseId: null, clicks: 0, orders: 0, earned: 0 };
      lines.set(key, found);
      return found;
    };
    for (const { ref, id } of social.showcase) lineOf(ref).showcaseId = id;
    for (const { ref, count } of social.clicks) lineOf(ref).clicks += count;
    for (const rewards of groupBy(recent, ({ item }) => itemRefKey(refOf(item)!)).values()) {
      const { orders, earned } = commissionStats(rewards);
      Object.assign(lineOf(refOf(rewards[0].item)!), { orders, earned });
    }
    // sort giữ thứ tự Trưng bày mới nhất cho các món chưa có số liệu.
    const top = [...lines.values()]
      .sort((a, b) => b.earned - a.earned || b.clicks - a.clicks)
      .slice(0, MAX_ITEMS);
    const promotedSince = new Map<string, Date>();
    for (const { ref, since: at } of social.promoted) {
      const key = itemRefKey(ref);
      const known = promotedSince.get(key);
      if (!known || at < known) promotedSince.set(key, at);
    }
    const owned = await this.market.owned(
      top.map(({ ref }) => ref),
      userId,
    );
    return {
      followerCount: social.followerCount,
      isCreator: isCreator(social.followerCount),
      clicks: social.clicks.reduce((total, { count }) => total + count, 0),
      orders: commissionStats(recent).orders,
      commission: {
        available: totals.get('AVAILABLE') ?? 0,
        pending: totals.get('PENDING') ?? 0,
      },
      items: top.map(({ ref, showcaseId, clicks, orders, earned }, index) => ({
        item: owned[index].card,
        kept: keptRate(owned[index], promotedSince.get(itemRefKey(ref)), now),
        showcaseId,
        clicks,
        orders,
        earned,
      })),
    };
  }
}
