/**
 * Service "Dành cho bạn" (docs/specs/market.md mục 8): gom món ứng viên từ hai nguồn hàng, xếp hạng theo người xem, rồi
 * chụp danh sách vào Redis để các trang sau nối tiếp đúng thứ tự dù sở thích vừa đổi. Bản chụp chỉ có mã món và lý do;
 * giá, ảnh, tình trạng luôn đọc lại từ database ở mỗi trang.
 */
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  marketQuerySchema,
  type ForYouPage,
  type ForYouQuery,
  type HomeCategory,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import type { MarketEntry } from '../../../common/market/market-page';
import { JsonCache, type CacheSpace } from '../../../infra/redis/json-cache';
import type { AuthenticatedUser } from '../../identity';
import { PeopleDirectoryService } from '../../people';
import { ProfileService } from '../../profile';
import {
  interestsOf,
  rankForYou,
  topCategories,
  type Candidate,
  type Pick as Suggested,
} from '../domain/for-you';
import { MarketSignalRepository } from '../repository/market-signal.repository';
import { signalsSince } from './market-interest.service';
import { MarketService } from './market-item.service';

const SNAPSHOT: CacheSpace = { name: 'market-for-you:v1', ttlSeconds: 900 };
/** Mỗi nguồn lấy ngần này món mới nhất, thêm món của các loại đang quan tâm để đồ đăng lâu vẫn có cơ hội. */
const NEWEST = 100;
const PER_INTEREST = 30;
const INTERESTS = 3;
const cursorSchema = z.tuple([z.uuid(), z.number().int().min(1).max(1000)]);

@Injectable()
export class ForYouService {
  constructor(
    private readonly market: MarketService,
    private readonly signals: MarketSignalRepository,
    private readonly people: PeopleDirectoryService,
    private readonly profiles: ProfileService,
    private readonly cache: JsonCache,
  ) {}

  async page(user: AuthenticatedUser, query: ForYouQuery): Promise<ForYouPage> {
    const [feedId, start] = query.cursor ? decode(query.cursor) : [randomUUID(), 0];
    // Khóa có id người xem nên con trỏ của người khác không mở được danh sách này. Bản chụp hết hạn thì dựng lại.
    const key = [user.id, query.condition, query.category ?? 'ALL', feedId].join(':');
    const build = async () => new Map([[key, await this.rank(user, query)]]);
    const ranked = (await this.cache.many(SNAPSHOT, [key], build)).get(key)!;
    const slice = ranked.slice(start, start + query.limit);
    const cards = await this.market.cards(
      slice.map(({ ref }) => ref),
      user.id,
    );
    const end = start + slice.length;
    return {
      // Món vừa bán hoặc vừa bị ẩn từ lúc chụp thì bỏ khỏi trang.
      items: slice.flatMap(({ reason }, index) =>
        cards[index].availability === 'AVAILABLE' ? [{ card: cards[index], reason }] : [],
      ),
      nextCursor: end < ranked.length ? encode(feedId, end) : null,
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
    const found = await Promise.all([
      search(query.category, NEWEST),
      ...interests.map((category) => search(category, PER_INTEREST)),
    ]);
    const candidates = new Map(found.flat().flatMap(candidateOf));
    const district = addresses.find(({ isDefault }) => isDefault)?.district ?? null;
    const viewer = { signals, followingIds: new Set(following), district };
    return rankForYou([...candidates.values()], viewer, now);
  }
}

/** Chỉ món đang mua được và không phải của chính người xem. */
function candidateOf({ ref, ownerId, value, card }: MarketEntry): [string, Candidate][] {
  const { category, price, district, soldCount, availability, isMine } = card;
  if (!category || price === null || isMine || availability !== 'AVAILABLE') return [];
  const item = { ref, ownerId, category, price, district, soldCount, publishedAt: value };
  return [[ref.id, item]];
}

const encode = (feedId: string, offset: number) =>
  Buffer.from(JSON.stringify([feedId, offset])).toString('base64url');

function decode(cursor: string): [string, number] {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString()));
  } catch {
    throw new AppException('VALIDATION_FAILED', 'Con trỏ phân trang không hợp lệ', 400);
  }
}
