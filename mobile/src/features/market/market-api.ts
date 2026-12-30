// Tầng đọc của Chợ: danh sách, thẻ món, món cùng loại, sản phẩm và gian hàng; mọi phản hồi qua schema dùng chung.
import {
  forYouPageSchema,
  marketAlternativesSchema,
  marketItemCardSchema,
  marketPageSchema,
  shopProductSchema,
  shopSchema,
  type ForYouReason,
  type ItemRef,
  type MarketItemCard,
} from '@homecare/shared';
import { z } from 'zod';

import { api } from '@/lib/api-client';

const path = (ref: ItemRef) => `${ref.kind}/${encodeURIComponent(ref.id)}`;

/** Món trong lưới Chợ, kèm lý do khi danh sách được xếp riêng cho người xem. */
export type FeedItem = { card: MarketItemCard; reason?: ForYouReason; about?: string | null };

/** `path` dựng bằng `marketSearch`. */
export async function listMarket(
  path: string,
): Promise<{ items: FeedItem[]; nextCursor: string | null }> {
  const page = await api('/market' + path);
  if (path.startsWith('/for-you')) return forYouPageSchema.parse(page);
  const { items, nextCursor } = marketPageSchema.parse(page);
  return { items: items.map((card) => ({ card })), nextCursor };
}
/** Món này thôi hiện trong gợi ý, loại hàng đó cũng bớt đi. */
export const dismissItem = (ref: ItemRef) =>
  api<void>('/market/items/' + path(ref) + '/dismiss', { method: 'POST' }).catch(() => undefined);
/** Báo đã mở trang món để lần sau gợi ý sát hơn. Lỗi thì thôi, người mua không cần biết. */
export const recordItemView = (ref: ItemRef) =>
  api<void>('/market/items/' + path(ref) + '/views', { method: 'POST' }).catch(() => undefined);
export async function getItemCard(ref: ItemRef) {
  return marketItemCardSchema.parse(await api('/market/items/' + path(ref)));
}
export async function getAlternatives(ref: ItemRef) {
  return marketAlternativesSchema.parse(await api('/market/alternatives/' + path(ref)));
}
export async function getShopProduct(id: string) {
  return shopProductSchema.parse(await api('/shop-products/' + encodeURIComponent(id)));
}
export async function getShop(id: string) {
  return shopSchema.parse(await api('/shops/' + encodeURIComponent(id)));
}
export async function listShopProducts(id: string) {
  return z
    .array(shopProductSchema)
    .parse(await api('/shops/' + encodeURIComponent(id) + '/products'));
}
