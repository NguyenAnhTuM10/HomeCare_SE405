/** Service danh mục đồ cũ: nguồn hàng "đồ cũ" của chợ, song song với ShopCatalogService của đồ mới. */
import { Injectable } from '@nestjs/common';
import type { MarketQuery } from '@homecare/shared';
import type { MarketKey, MarketSource, ModelMatch } from '../../../common/market/market-page';
import { modelKey } from '../../../common/market/model-key';
import { listingEntry } from '../mapper/resale-catalog.mapper';
import { ResaleCatalogRepository } from '../repository/resale-catalog.repository';

const SAME_MODEL_MAX = 11;

@Injectable()
export class ResaleCatalogService implements MarketSource {
  readonly kind = 'LISTING';

  constructor(private readonly listings: ResaleCatalogRepository) {}

  async cards(ids: string[], viewerId: string | null) {
    if (!ids.length) return [];
    const now = new Date();
    const rows = await this.listings.findVisible(ids, now);
    return rows.map((row) => listingEntry(row, viewerId, 'NEWEST', now));
  }

  async search(
    query: MarketQuery,
    cursor: MarketKey | null,
    viewerId: string | null,
    sellerId?: string,
  ) {
    const now = new Date();
    const rows = await this.listings.search(query, cursor, now, sellerId);
    return rows.map((row) => listingEntry(row, viewerId, query.sort, now));
  }

  async sameModel(match: ModelMatch, viewerId: string | null) {
    const now = new Date();
    const { keyed, unkeyed } = await this.listings.findSameModel(match, now);
    const matched = unkeyed.filter((row) => modelKey(row.brand, row.model) === match.modelKey);
    return [...keyed, ...matched]
      .sort((a, b) => a.askingPrice! - b.askingPrice! || b.id.localeCompare(a.id))
      .slice(0, SAME_MODEL_MAX)
      .map((row) => listingEntry(row, viewerId, 'PRICE_ASC', now));
  }
}
