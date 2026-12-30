/**
 * Service "Dành cho bạn" của Chợ (docs/specs/market.md mục 8): gom món ứng viên từ hai nguồn hàng, xếp hạng theo người
 * xem, rồi trả từng trang qua `RankedFeed`. Giá, ảnh, tình trạng luôn đọc lại từ database ở mỗi trang.
 */
import { Injectable } from '@nestjs/common';
import {
  marketQuerySchema,
  type ForYouPage,
  type ForYouQuery,
  type HomeCategory,
  type ItemRef,
} from '@homecare/shared';
import type { MarketEntry } from '../../../common/market/market-page';
import type { CacheSpace } from '../../../infra/redis/json-cache';
import { RankedFeed } from '../../../infra/redis/ranked-feed';
import type { AuthenticatedUser } from '../../identity';
import { PeopleDirectoryService } from '../../people';
import { ProfileService } from '../../profile';
import {
  interestsOf,
  rankForYou,
  topCategories,
  type Candidate,
  type Pick as Suggested,
  type Signal,
} from '../domain/for-you';
import { MarketSignalRepository } from '../repository/market-signal.repository';
import { signalsSince } from './market-interest.service';
import { MarketService } from './market-item.service';

const SNAPSHOT: CacheSpace = { name: 'market-for-you:v2', ttlSeconds: 900 };
/** Mỗi nguồn lấy ngần này món mới nhất, thêm món của các loại đang quan tâm để đồ đăng lâu vẫn có cơ hội. */
const NEWEST = 100;
const PER_INTEREST = 30;
const INTERESTS = 3;
const RECENT_ITEMS = 10;

@Injectable()
export class ForYouService {
  constructor(
    private readonly market: MarketService,
    private readonly signals: MarketSignalRepository,
    private readonly people: PeopleDirectoryService,
    private readonly profiles: ProfileService,
    private readonly feed: RankedFeed,
  ) {}

  async page(user: AuthenticatedUser, query: ForYouQuery): Promise<ForYouPage> {
    const owner = [user.id, query.condition, query.category ?? 'ALL'].join(':');
    const { items, nextCursor } = await this.feed.slice(SNAPSHOT, owner, query, () =>
      this.rank(user, query),
    );
    const cards = await this.market.cards(
      items.map(({ ref }) => ref),
      user.id,
    );
    return {
      // Món vừa bán hoặc vừa bị ẩn từ lúc chụp thì bỏ khỏi trang.
      items: items.flatMap(({ reason, about }, index) =>
        cards[index].availability === 'AVAILABLE' ? [{ card: cards[index], reason, about }] : [],
      ),
      nextCursor,
    };
  }

  private async rank(user: AuthenticatedUser, query: ForYouQuery): Promise<Suggested[]> {
    const now = new Date();
    const [signals, following, addresses] = await Promise.all([
      this.signals.recent(user.id, signalsSince(now)),
      this.people.followingIds(user.id),
      this.profiles.listAddresses(user.id),
    ]);
    const search = (category: HomeCategory | undefined, limit: number) =>
      this.market.newest(
        { ...marketQuerySchema.parse({}), condition: query.condition, category, limit },
        user.id,
      );
    const interests = query.category ? [] : topCategories(interestsOf(signals, now), INTERESTS);
    const [recentTitles, ...found] = await Promise.all([
      this.recentTitles(user.id, signals),
      search(query.category, NEWEST),
      ...interests.map((category) => search(category, PER_INTEREST)),
    ]);
    const candidates = new Map(found.flat().flatMap(candidateOf));
    const district = addresses.find(({ isDefault }) => isDefault)?.district ?? null;
    const viewer = { signals, recentTitles, followingIds: new Set(following), district };
    return rankForYou([...candidates.values()], viewer, now);
  }

  /** Tên các món người này vừa thật sự mở, thích hoặc thêm giỏ; tìm kiếm và đã ẩn thì không tính. */
  private async recentTitles(userId: string, signals: Signal[]): Promise<string[]> {
    const touched = signals.filter(
      ({ type, ref }) => ref.kind !== 'POST' && ['VIEW', 'LIKE', 'CART'].includes(type),
    );
    const refs = touched.slice(0, RECENT_ITEMS).map(({ ref }) => ref as ItemRef);
    const cards = await this.market.cards(refs, userId);
    return [...new Set(cards.flatMap(({ title }) => title ?? []))];
  }
}

/** Chỉ món đang mua được và không phải của chính người xem. */
function candidateOf({ ref, ownerId, value, card }: MarketEntry): [string, Candidate][] {
  const { title, category, price, district, soldCount, availability, isMine } = card;
  if (!title || !category || price === null || isMine || availability !== 'AVAILABLE') return [];
  const item = { ref, title, ownerId, category, price, district, soldCount, publishedAt: value };
  return [[ref.id, item]];
}
