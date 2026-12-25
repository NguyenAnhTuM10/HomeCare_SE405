// Tầng đọc của Chợ: danh sách, thẻ món, món cùng loại, sản phẩm và gian hàng; mọi phản hồi qua schema dùng chung.
import {
  marketAlternativesSchema,
  marketItemCardSchema,
  marketPageSchema,
  shopProductSchema,
  shopSchema,
  type ItemRef,
} from '@homecare/shared';
import { z } from 'zod';

import { api } from '@/lib/api-client';

const path = (ref: ItemRef) => `${ref.kind}/${encodeURIComponent(ref.id)}`;

/** `search` dựng bằng `marketSearch`. */
export async function listMarket(search: string) {
  return marketPageSchema.parse(await api('/market/items' + search));
}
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
