// Trang quản lý tiếp thị liên kết: ghép lượt bấm và Trưng bày (module social) với đơn và hoa hồng (module orders).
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
import { PrismaService } from '../../../common/prisma/prisma.service';
import { MarketItemService } from '../../market';
import { ReferralService } from '../ports';
import { OrderStockService } from './order-stock.service';

const DAY = 86_400_000;
const MAX_ITEMS = 50;
const MAX_PROMOTERS = 20;

@Injectable()
export class AffiliateService {
  constructor(
    private readonly db: PrismaService,
    private readonly referrals: ReferralService,
    private readonly stock: OrderStockService,
    private readonly market: MarketItemService,
  ) {}

  /** Chủ món xem ai đang giới thiệu món của mình và họ mang về bao nhiêu đơn. Không phải chủ thì 404. */
  async promoters(userId: string, ref: ItemRef): Promise<ItemPromoter[]> {
    const [entry] = await this.market.owned([ref], userId);
    if (!entry || entry.ownerId !== userId) throw AppException.notFound('Không tìm thấy món này');
    const since = new Date(Date.now() - AFFILIATE_DAYS * DAY);
    const sold = await this.db.commission.groupBy({
      by: ['referrerId'],
      // RESERVED là đơn chưa trả tiền, chưa tính là đơn.
      where: {
        status: { in: ['PENDING', 'AVAILABLE'] },
        createdAt: { gte: since },
        orderItem: ref.kind === 'PRODUCT' ? { productId: ref.id } : { listingId: ref.id },
      },
      _count: { id: true },
      _sum: { amount: true },
    });
    const people = await this.referrals.promoters(
      ref,
      userId,
      since,
      sold.map((row) => row.referrerId),
    );
    return people
      .map(({ userId: referrerId, ...promoter }) => {
        const own = sold.find((row) => row.referrerId === referrerId);
        return { ...promoter, orders: own?._count.id ?? 0, paid: own?._sum.amount ?? 0 };
      })
      .sort((a, b) => b.orders - a.orders || b.clicks - a.clicks || b.postCount - a.postCount)
      .slice(0, MAX_PROMOTERS);
  }

  async dashboard(userId: string): Promise<AffiliateDashboard> {
    const since = new Date(Date.now() - AFFILIATE_DAYS * DAY);
    const [social, totals, recent] = await Promise.all([
      this.referrals.summary(userId, since),
      this.db.commission.groupBy({
        by: ['status'],
        where: { referrerId: userId },
        _sum: { amount: true },
      }),
      // RESERVED là đơn chưa trả tiền, chưa tính là đơn.
      this.db.commission.findMany({
        where: {
          referrerId: userId,
          status: { in: ['PENDING', 'AVAILABLE'] },
          createdAt: { gte: since },
        },
        select: { amount: true, orderItem: { select: { productId: true, listingId: true } } },
      }),
    ]);
    const sum = (status: 'PENDING' | 'AVAILABLE') =>
      totals.find((row) => row.status === status)?._sum.amount ?? 0;

    type Line = Omit<AffiliateDashboard['items'][number], 'item'> & { ref: ItemRef };
    const lines = new Map<string, Line>();
    const line = (ref: ItemRef) => {
      const key = itemRefKey(ref);
      const found = lines.get(key) ?? { ref, showcaseId: null, clicks: 0, orders: 0, earned: 0 };
      lines.set(key, found);
      return found;
    };
    for (const { ref, id } of social.showcase) line(ref).showcaseId = id;
    for (const { ref, count } of social.clicks) line(ref).clicks += count;
    for (const { amount, orderItem } of recent) {
      const { listingId, productId } = orderItem;
      const entry = line(
        listingId ? { kind: 'LISTING', id: listingId } : { kind: 'PRODUCT', id: productId! },
      );
      entry.orders += 1;
      entry.earned += amount;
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
      commission: { available: sum('AVAILABLE'), pending: sum('PENDING') },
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
