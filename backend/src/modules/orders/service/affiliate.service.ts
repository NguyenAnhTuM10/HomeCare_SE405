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
import { refOf } from '../../../common/market/item-ref';
import { MarketItemService, ReferralService } from '../ports';
import { CommissionRepository } from '../repository/commission.repository';
import { OrderStockService } from './order-stock.service';

const DAY_MS = 86_400_000;
const MAX_ITEMS = 50;
const MAX_PROMOTERS = 20;
const windowStart = () => new Date(Date.now() - AFFILIATE_DAYS * DAY_MS);

type Line = Omit<AffiliateDashboard['items'][number], 'item'> & { ref: ItemRef };

@Injectable()
export class AffiliateService {
  constructor(
    private readonly commissions: CommissionRepository,
    private readonly referrals: ReferralService,
    private readonly stock: OrderStockService,
    private readonly market: MarketItemService,
  ) {}

  /** Chủ món xem ai đang giới thiệu món của mình và họ mang về bao nhiêu đơn. Không phải chủ thì 404. */
  async promoters(userId: string, ref: ItemRef): Promise<ItemPromoter[]> {
    const [entry] = await this.market.owned([ref], userId);
    if (!entry || entry.ownerId !== userId) throw AppException.notFound('Không tìm thấy món này');
    const since = windowStart();
    const sold = await this.commissions.countByReferrer(ref, since);
    const people = await this.referrals.promoters(ref, userId, since, [...sold.keys()]);
    return people
      .map(({ userId: referrerId, ...promoter }) => ({
        ...promoter,
        ...(sold.get(referrerId) ?? { orders: 0, paid: 0 }),
      }))
      .sort((a, b) => b.orders - a.orders || b.clicks - a.clicks || b.postCount - a.postCount)
      .slice(0, MAX_PROMOTERS);
  }

  async dashboard(userId: string): Promise<AffiliateDashboard> {
    const since = windowStart();
    const [social, totals, recent] = await Promise.all([
      this.referrals.summary(userId, since),
      this.commissions.sumByStatus(userId),
      this.commissions.listCounted(userId, since),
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
    for (const { amount, item } of recent) {
      const line = lineOf(refOf(item)!);
      line.orders += 1;
      line.earned += amount;
    }
    // sort giữ thứ tự Trưng bày mới nhất cho các món chưa có số liệu.
    const top = [...lines.values()]
      .sort((a, b) => b.earned - a.earned || b.clicks - a.clicks)
      .slice(0, MAX_ITEMS);
    const cards = await this.stock.cards(
      top.map(({ ref }) => ref),
      userId,
    );
    return {
      followerCount: social.followerCount,
      isCreator: isCreator(social.followerCount),
      clicks: social.clicks.reduce((total, { count }) => total + count, 0),
      orders: recent.length,
      commission: {
        available: totals.get('AVAILABLE') ?? 0,
        pending: totals.get('PENDING') ?? 0,
      },
      items: top.map(({ showcaseId, clicks, orders, earned }, index) => ({
        item: cards[index],
        showcaseId,
        clicks,
        orders,
        earned,
      })),
    };
  }
}
