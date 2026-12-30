/** Service chợ: dựng lại thẻ theo lô và gộp hai nguồn bằng một con trỏ. */
import { Injectable } from '@nestjs/common';
import {
  itemRefKey,
  type ItemRef,
  type MarketAlternatives,
  type MarketItemCard,
  type MarketPage,
  type MarketQuery,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import type { CommissionCut } from '../../../common/market/commission';
import {
  compareEntries,
  unavailableCard,
  type MarketEntry,
  type MarketSource,
} from '../../../common/market/market-page';
import { PeopleDirectoryService } from '../../people';
import { ResaleCatalogService } from '../../resale';
import { ShopCatalogService } from '../../shop';
import { decodeCursor, encodeCursor } from '../domain/market-cursor';

/** Đồ mới là sản phẩm của shop, đồ cũ là tin của người dùng. */
const conditionKinds: Record<MarketQuery['condition'], readonly ItemRef['kind'][]> = {
  ALL: ['PRODUCT', 'LISTING'],
  NEW: ['PRODUCT'],
  USED: ['LISTING'],
};

export type OwnedCard = {
  card: MarketItemCard;
  ownerId: string | null;
  commissionCuts: CommissionCut[];
};

export abstract class MarketItemService {
  /**
   * Thẻ kèm phần chỉ dùng trong server: id chủ món (null khi món không còn hiện) và các lần shop hạ hoa hồng gần đây,
   * để tính ai được hưởng bao nhiêu. Không bao giờ trả hai phần này ra ngoài.
   */
  abstract owned(refs: ItemRef[], viewerId: string | null): Promise<OwnedCard[]>;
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

  async owned(refs: ItemRef[], viewerId: string | null): Promise<OwnedCard[]> {
    const entries = await this.entries(refs, viewerId);
    return refs.map((ref) => {
      const entry = entries.get(itemRefKey({ ...ref, id: ref.id.toLowerCase() }));
      return {
        card: entry?.card ?? unavailableCard(ref),
        ownerId: entry?.ownerId ?? null,
        commissionCuts: entry?.commissionCuts ?? [],
      };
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

  /** Món mới nhất của cả hai nguồn, chưa kèm tên người bán: đầu vào của phần gợi ý. */
  async newest(query: MarketQuery, viewerId: string): Promise<MarketEntry[]> {
    const found = await Promise.all(
      this.sources
        .filter(({ kind }) => conditionKinds[query.condition].includes(kind))
        .map((source) => source.search({ ...query, sort: 'NEWEST' }, null, viewerId)),
    );
    return found.flat();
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
