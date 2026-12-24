/** Layer service: dựng lại thẻ theo lô và gộp hai nguồn bằng một con trỏ. */
import { Injectable } from '@nestjs/common';
import {
  itemRefKey,
  itemRefSchema,
  type ItemRef,
  type MarketAlternatives,
  type MarketItemCard,
  type MarketPage,
  type MarketQuery,
} from '@homecare/shared';
import { AppException } from '../../common/http/app.exception';
import {
  compareEntries,
  unavailableCard,
  type MarketEntry,
  type MarketKey,
  type MarketSource,
} from '../../common/market/market-page';
import { PeopleDirectoryService } from '../people';
import { ResaleCatalogService } from '../resale';
import { ShopCatalogService } from '../shop';

/** Đồ mới là sản phẩm của shop, đồ cũ là tin của người dùng. */
const conditionKinds: Record<MarketQuery['condition'], readonly ItemRef['kind'][]> = {
  ALL: ['PRODUCT', 'LISTING'],
  NEW: ['PRODUCT'],
  USED: ['LISTING'],
};

export abstract class MarketItemService {
  /**
   * Thẻ kèm id chủ món, chỉ dùng trong server để biết món có phải của người đăng bài hay không.
   * `ownerId` null khi món không còn hiện. Không bao giờ trả id này ra ngoài.
   */
  abstract owned(
    refs: ItemRef[],
    viewerId: string | null,
  ): Promise<{ card: MarketItemCard; ownerId: string | null }[]>;
  abstract cards(refs: ItemRef[], viewerId: string | null): Promise<MarketItemCard[]>;
}

@Injectable()
export class MarketService implements MarketItemService {
  /** Thêm một nguồn hàng nữa thì chỉ thêm vào đây. */
  private readonly sources: readonly MarketSource[];

  constructor(
    shop: ShopCatalogService,
    resale: ResaleCatalogService,
    private readonly people: PeopleDirectoryService,
  ) {
    this.sources = [shop, resale];
  }

  async cards(refs: ItemRef[], viewerId: string | null) {
    return (await this.owned(refs, viewerId)).map(({ card }) => card);
  }

  async owned(refs: ItemRef[], viewerId: string | null) {
    const entries = await this.entries(refs, viewerId);
    return refs.map((ref) => {
      const entry = entries.get(itemRefKey({ ...ref, id: ref.id.toLowerCase() }));
      return { card: entry?.card ?? unavailableCard(ref), ownerId: entry?.ownerId ?? null };
    });
  }

  async list(query: MarketQuery, viewerId: string): Promise<MarketPage> {
    if (
      query.minPrice !== undefined &&
      query.maxPrice !== undefined &&
      query.minPrice > query.maxPrice
    )
      throw new AppException('VALIDATION_FAILED', 'Khoảng giá không hợp lệ', 400);
    const cursor = query.cursor ? decodeCursor(query.cursor, query.sort) : null;
    // Lọc theo trang cá nhân: app gửi publicId, không bao giờ là id tài khoản.
    const owner = query.seller ? await this.people.find(query.seller) : null;
    if (query.seller && !owner) return { items: [], nextCursor: null };
    const found = await Promise.all(
      this.sources
        .filter(({ kind }) => conditionKinds[query.condition].includes(kind))
        .map((source) => source.search(query, cursor, viewerId, owner?.userId)),
    );
    const rows = found.flat().sort((a, b) => compareEntries(query.sort, a, b));
    const page = await this.withSellers(rows.slice(0, query.limit));
    const last = page.at(-1);
    return {
      items: page.map((row) => row.card),
      nextCursor: last && rows.length > page.length ? encodeCursor(last, query.sort) : null,
    };
  }

  async alternatives(ref: ItemRef, viewerId: string): Promise<MarketAlternatives> {
    const row = (await this.entries([ref], viewerId)).get(
      itemRefKey({ ...ref, id: ref.id.toLowerCase() }),
    );
    if (!row?.modelKey || !row.card.category) return { buyNew: null, buyUsed: null, similar: [] };
    const match = { category: row.card.category, modelKey: row.modelKey };
    const found = await Promise.all(
      this.sources.map((source) =>
        source.sameModel(
          { ...match, exclude: source.kind === ref.kind ? ref.id : undefined },
          viewerId,
        ),
      ),
    );
    const all = await this.withSellers(found.flat());
    // Đang xem đồ mới thì gợi ý đồ cũ cùng mẫu, và ngược lại; món gợi ý không lặp ở "cùng loại".
    const other = all.find((entry) => entry.ref.kind !== ref.kind)?.card ?? null;
    return {
      buyNew: ref.kind === 'LISTING' ? other : null,
      buyUsed: ref.kind === 'PRODUCT' ? other : null,
      similar: all
        .filter((entry) => entry.card !== other)
        .sort((a, b) => compareEntries('PRICE_ASC', a, b))
        .slice(0, 10)
        .map((entry) => entry.card),
    };
  }

  private async entries(refs: ItemRef[], viewerId: string | null) {
    const found = await Promise.all(
      this.sources.map((source) => {
        const ids = refs
          .filter(({ kind }) => kind === source.kind)
          .map(({ id }) => id.toLowerCase());
        return source.cards([...new Set(ids)], viewerId);
      }),
    );
    const rows = await this.withSellers(found.flat());
    return new Map(rows.map((entry) => [itemRefKey(entry.ref), entry]));
  }

  /** Shop giữ tên shop, cá nhân dùng tên tự đặt; cả hai kèm publicId để mở trang cá nhân. */
  private async withSellers(entries: MarketEntry[]) {
    const people = await this.people.people(entries.map((entry) => entry.ownerId));
    for (const { card, ownerId } of entries) {
      const person = people.get(ownerId);
      card.seller = {
        name: card.seller?.name ?? person?.name ?? 'Người bán',
        shopId: card.seller?.shopId ?? null,
        publicId: person?.publicId ?? null,
      };
    }
    return entries;
  }
}

export function encodeCursor({ ref, value }: MarketKey, sort: MarketQuery['sort']) {
  return Buffer.from(JSON.stringify([sort, value, ref.kind, ref.id])).toString('base64url');
}

export function decodeCursor(token: string, sort: MarketQuery['sort']): MarketKey {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(token)) throw new Error();
    const data = JSON.parse(Buffer.from(token, 'base64url').toString());
    if (!Array.isArray(data) || data.length !== 4) throw new Error();
    const [encodedSort, value, kind, id] = data;
    const max = sort === 'NEWEST' ? 8.64e15 : sort === 'COMMISSION_DESC' ? 20 : 100_000_000;
    if (encodedSort !== sort || !Number.isSafeInteger(value) || value < 0 || value > max)
      throw new Error();
    return { value, ref: itemRefSchema.parse({ kind, id }) };
  } catch {
    throw new AppException('VALIDATION_FAILED', 'Con trỏ phân trang không hợp lệ', 400);
  }
}
