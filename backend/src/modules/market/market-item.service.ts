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
} from '../../common/market/market-page';
import { PeopleDirectoryService } from '../people';
import { ResaleCatalogService } from '../resale';
import { ShopCatalogService } from '../shop';

export abstract class MarketItemService {
  abstract cards(refs: ItemRef[], viewerId: string | null): Promise<MarketItemCard[]>;
}

@Injectable()
export class MarketService implements MarketItemService {
  constructor(
    private readonly shop: ShopCatalogService,
    private readonly resale: ResaleCatalogService,
    private readonly people: PeopleDirectoryService,
  ) {}

  async cards(refs: ItemRef[], viewerId: string | null) {
    const entries = await this.entries(refs, viewerId);
    return refs.map(
      (ref) =>
        entries.get(itemRefKey({ ...ref, id: ref.id.toLowerCase() }))?.card ?? unavailableCard(ref),
    );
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
    const [products, listings] = await Promise.all([
      query.condition === 'USED' ? [] : this.shop.search(query, cursor, viewerId, owner?.userId),
      query.condition === 'NEW' ? [] : this.resale.search(query, cursor, viewerId, owner?.userId),
    ]);
    const rows = [...products, ...listings].sort((a, b) => compareEntries(query.sort, a, b));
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
    const [products, listings] = await Promise.all([
      this.shop.sameModel(
        { ...match, exclude: ref.kind === 'PRODUCT' ? ref.id : undefined },
        viewerId,
      ),
      this.resale.sameModel(
        { ...match, exclude: ref.kind === 'LISTING' ? ref.id : undefined },
        viewerId,
      ),
    ]);
    await this.withSellers([...products, ...listings]);
    const buyNew = ref.kind === 'LISTING' ? (products[0]?.card ?? null) : null;
    const buyUsed = ref.kind === 'PRODUCT' ? (listings[0]?.card ?? null) : null;
    const similar = [...products, ...listings]
      .filter((entry) => entry.card !== buyNew && entry.card !== buyUsed)
      .sort((a, b) => compareEntries('PRICE_ASC', a, b))
      .slice(0, 10)
      .map((entry) => entry.card);
    return { buyNew, buyUsed, similar };
  }

  private async entries(refs: ItemRef[], viewerId: string | null) {
    const products = new Set<string>();
    const listings = new Set<string>();
    for (const ref of refs)
      (ref.kind === 'PRODUCT' ? products : listings).add(ref.id.toLowerCase());
    const [newRows, usedRows] = await Promise.all([
      this.shop.cards([...products], viewerId),
      this.resale.cards([...listings], viewerId),
    ]);
    const rows = await this.withSellers([...newRows, ...usedRows]);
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
