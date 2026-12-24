/**
 * Service kho của đơn hàng. [GoF: Facade] Đơn chỉ gọi giữ, bán, trả hàng ở đây; tin đồ cũ (`resale`) và tồn kho của shop
 * nằm phía sau, nên luồng tiền không phải biết hàng đến từ đâu. Mọi thao tác dùng chung `tx` của đơn.
 */
import { Injectable } from '@nestjs/common';
import { itemRefKey, type CartLine, type MarketItemCard, type ItemRef } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import {
  MarketItemService,
  ResaleSaleService,
  ShopStatsService,
  ShopStockService,
  type SaleLine,
} from '../ports';
import { FulfilmentRepository } from '../repository/fulfilment.repository';

function priceChanged() {
  return AppException.conflict('ITEM_PRICE_CHANGED', 'Giá đã thay đổi, vui lòng kiểm tra lại');
}
function unavailable(): never {
  throw AppException.conflict('ITEM_UNAVAILABLE', 'Món hàng không còn bán hoặc đã thay đổi');
}
type StockLine = { listingId: string | null; variantId: string | null; qty: number };

@Injectable()
export class OrderStockService {
  constructor(
    private readonly market: MarketItemService,
    private readonly resale: ResaleSaleService,
    private readonly shop: ShopStockService,
    private readonly stats: ShopStatsService,
    private readonly fulfilment: FulfilmentRepository,
  ) {}

  recordSold(sellerId: string, items: { productId: string | null; qty: number }[], tx: DbClient) {
    const lines = items.flatMap(({ productId, qty }) => (productId ? [{ productId, qty }] : []));
    return this.stats.addSold(sellerId, lines, tx);
  }

  async cards(refs: ItemRef[], userId: string) {
    const unique = new Map(refs.map((ref) => [itemRefKey(ref), ref]));
    const cards = refs.length ? await this.market.cards([...unique.values()], userId) : [];
    const byRef = new Map(cards.map((card) => [itemRefKey(card.ref), card]));
    return refs.map((ref) => byRef.get(itemRefKey(ref)) ?? unavailable());
  }

  async reserve(items: CartLine[], buyerId: string, cards: MarketItemCard[], tx: DbClient) {
    const listings = items
      .filter((i) => !i.variantId)
      .map((i) => i.ref.id)
      .sort();
    const variants = items
      .flatMap((i) =>
        i.variantId ? [{ variantId: i.variantId, qty: i.qty, version: i.version }] : [],
      )
      .sort((a, b) => a.variantId.localeCompare(b.variantId));
    // Giỏ đảo thứ tự vẫn khóa hết tin cũ theo id rồi mới tới phân loại, tránh chờ chéo.
    const used = listings.length ? await this.resale.lockForSale(listings, buyerId, tx) : [];
    const fresh = variants.length
      ? await this.reserveVariants(variants, items, cards, buyerId, tx)
      : [];
    const lines = [...used, ...fresh];
    if (lines.length !== items.length) unavailable();
    return items.map((item, index) => this.checked(item, lines, cards[index], buyerId));
  }

  private async reserveVariants(
    variants: Parameters<ShopStockService['reserve']>[0],
    items: CartLine[],
    cards: MarketItemCard[],
    buyerId: string,
    tx: DbClient,
  ) {
    try {
      return await this.shop.reserve(variants, buyerId, tx);
    } catch (error) {
      // Kho có thể bác phiên bản cũ trước khi trả giá. Nếu giá đã xem nằm ngoài
      // khoảng giá hiện tại thì chắc chắn đã đổi, kể cả sản phẩm nhiều phân loại.
      if (error instanceof AppException && error.code === 'ITEM_UNAVAILABLE') {
        for (const [index, item] of items.entries()) {
          const card = cards[index];
          if (
            item.variantId &&
            card.availability === 'AVAILABLE' &&
            card.price !== null &&
            (item.seenPrice < card.price || item.seenPrice > (card.priceMax ?? card.price))
          )
            throw priceChanged();
        }
      }
      throw error;
    }
  }
  private checked(item: CartLine, lines: SaleLine[], card: MarketItemCard, buyerId: string) {
    const line = lines.find(
      (i) => i.variantId === item.variantId && itemRefKey(item.ref) === itemRefKey(i.ref),
    );
    if (!line || !card.seller || card.availability !== 'AVAILABLE') unavailable();
    if (line.sellerId === buyerId || card.isMine)
      throw AppException.conflict('ITEM_IS_YOURS', 'Bạn không thể mua món của mình');
    if (line.unitPrice !== item.seenPrice) throw priceChanged();
    return { ...line, qty: item.qty, seller: card.seller, photoPath: card.photoPath };
  }

  async hold(items: CartLine[], until: Date, tx: DbClient) {
    for (const id of items
      .filter((i) => !i.variantId)
      .map((i) => i.ref.id)
      .sort())
      await this.resale.hold(id, until, tx);
  }

  async finish(orderId: string, sold: boolean, tx: DbClient) {
    const rows = await this.fulfilment.closeHolds(orderId, sold ? 'CONSUMED' : 'RELEASED', tx);
    if (!sold) return this.giveBack(rows, 'RELEASED', tx);
    for (const id of this.listings(rows)) await this.resale.markSold(id, tx);
  }

  /** RELEASED: chưa trả tiền. CANCELLED: đã trả nhưng chưa giao. RETURNED: hàng đã đi rồi về. */
  async giveBack(rows: StockLine[], why: 'RELEASED' | 'CANCELLED' | 'RETURNED', tx: DbClient) {
    for (const id of this.listings(rows)) {
      if (why === 'RETURNED') await this.resale.reopenAfterReturn(id, tx);
      else if (why === 'CANCELLED') await this.resale.reopenAfterCancel(id, tx);
      else await this.resale.releaseHold(id, tx);
    }
    const variants = rows
      .flatMap(({ variantId, qty }) => (variantId ? [{ variantId, qty }] : []))
      .sort((a, b) => a.variantId.localeCompare(b.variantId));
    if (variants.length) await this.shop.giveBack(variants, tx);
  }
  private listings(rows: StockLine[]) {
    return rows.flatMap((row) => (row.listingId ? [row.listingId] : [])).sort();
  }
}
