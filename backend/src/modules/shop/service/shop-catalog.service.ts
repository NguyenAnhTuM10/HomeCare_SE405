/** Service danh mục: nguồn hàng "đồ mới" của chợ, và thông tin liên hệ gian hàng cho module khác. */
import { Injectable } from '@nestjs/common';
import type { MarketQuery } from '@homecare/shared';
import type { MarketKey, MarketSource, ModelMatch } from '../../../common/market/market-page';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { shopPhotoPath } from '../mapper/shop.mapper';
import { marketEntry } from '../mapper/shop-product.mapper';
import { ShopProductRepository } from '../repository/shop-product.repository';
import { ShopRepository } from '../repository/shop.repository';

export type ShopContact = {
  id: string;
  name: string;
  logoPath: string | null;
  ownerId: string;
  isOpen: boolean;
};

@Injectable()
export class ShopCatalogService implements MarketSource {
  readonly kind = 'PRODUCT';

  constructor(
    private readonly products: ShopProductRepository,
    private readonly shops: ShopRepository,
  ) {}

  async cards(ids: string[], viewerId: string | null) {
    if (!ids.length) return [];
    const rows = await this.products.findCards(ids, new Date());
    return rows.map((row) => marketEntry(row, viewerId, 'NEWEST'));
  }

  async search(
    query: MarketQuery,
    cursor: MarketKey | null,
    viewerId: string | null,
    ownerId?: string,
  ) {
    const rows = await this.products.search(query, cursor, ownerId);
    return rows.map((row) => marketEntry(row, viewerId, query.sort));
  }

  async sameModel(match: ModelMatch, viewerId: string | null) {
    const rows = await this.products.findSameModel(match);
    return rows.map((row) => marketEntry(row, viewerId, 'PRICE_ASC'));
  }

  /** Tên, logo và chủ của các gian hàng, để khung nhắn tin hiện đúng tên shop. */
  async contacts(shopIds: string[], tx?: DbClient) {
    const rows = shopIds.length ? await this.shops.findMany(shopIds, tx) : [];
    return new Map(
      rows.map((row): [string, ShopContact] => [
        row.id,
        {
          id: row.id,
          name: row.name,
          logoPath: shopPhotoPath(row.id, row.logoKey),
          ownerId: row.ownerId,
          isOpen: row.status === 'ACTIVE',
        },
      ]),
    );
  }

  /** Gian hàng đang hoạt động của một người, để trang cá nhân dẫn sang. */
  async activeShopId(ownerId: string): Promise<string | null> {
    return (await this.shops.findActiveIdByOwner(ownerId))?.id ?? null;
  }
}
