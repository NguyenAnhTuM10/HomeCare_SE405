// Tầng dữ liệu đơn hàng: giỏ, xem trước, đặt, thao tác của người mua và người bán.
// Mọi POST của đơn kèm Idempotency-Key: cùng việc, cùng nội dung thì dùng lại khóa khi thử lại.
import {
  orderCartSchema,
  orderPreviewSchema,
  purchaseOrderSchema,
  sellerOrderViewSchema,
  type ItemRef,
  type OpenReturn,
  type OrderPreview,
  type OrderReviewInput,
  type ReturnReply,
} from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { z } from 'zod';

import { shouldDiscardPaymentKey } from '@/features/customer/payment/payment-state';
import { listThreads } from '@/features/resale/chat/chat-api';
import { api, ApiError } from '@/lib/api-client';
import { interestChanged } from '@/lib/interest';
import { invalidate } from '@/lib/query';
import { getShopProduct } from '../market/market-api';
import { toCartLine, type CartEntry } from './order-logic';

const encode = encodeURIComponent;
// Server của phần đơn gửi thêm `version` cho phân loại.
const cartSchema = z.array(
  orderCartSchema.element.extend({ version: z.number().int().positive().optional() }),
);

export async function getCart() {
  return cartSchema.parse(await api('/orders/cart'));
}

/** Giá trả được người bán đồng ý (nếu có) cho từng tin đồ cũ. */
export async function acceptedOffers() {
  const { items } = await listThreads();
  return new Map(
    items
      .filter((t) => t.side === 'BUYER' && t.activeOffer?.status === 'ACCEPTED')
      .map((t) => [t.listing.id, t.activeOffer!.amount]),
  );
}

/** Giỏ kèm giá, tồn hiện tại của đúng phân loại để báo từng món bị đổi. */
export async function loadCart(): Promise<CartEntry[]> {
  const lines = await getCart();
  const offers = lines.some((l) => l.ref.kind === 'LISTING')
    ? await acceptedOffers().catch(() => new Map<string, number>())
    : new Map<string, number>();
  const ids = [...new Set(lines.filter((l) => l.ref.kind === 'PRODUCT').map((l) => l.ref.id))];
  const products = new Map(
    await Promise.all(
      ids.map(async (id) => {
        const product = await getShopProduct(id).catch((e: unknown) => {
          // Sản phẩm đã ẩn hoặc shop bị treo: dòng giỏ hiện "Không còn bán".
          if (e instanceof ApiError && e.status === 404) return null;
          throw e;
        });
        return [id, product] as const;
      }),
    ),
  );
  return lines.map((line) => {
    const variant = products.get(line.ref.id)?.variants.find((v) => v.id === line.variantId);
    const listing = line.ref.kind === 'LISTING';
    return {
      id: line.id,
      ref: line.ref,
      variantId: line.variantId,
      variantLabel: variant?.label ?? null,
      qty: line.qty,
      seenPrice: listing ? (offers.get(line.ref.id) ?? line.seenPrice) : line.seenPrice,
      card: line.card,
      price: listing ? (offers.get(line.ref.id) ?? line.card.price) : (variant?.price ?? null),
      stock: listing ? 1 : (variant?.available ?? 0),
      version: variant?.version ?? line.version,
    };
  });
}

// Sửa giỏ hay đơn thì báo ngay các khóa liên quan đã cũ, nên màn hình không phải tự nhớ tải lại chỗ nào.
export async function putCart(line: ReturnType<typeof toCartLine>) {
  await api('/orders/cart', { method: 'PUT', body: line });
  invalidate('cart', 'cart-detail');
}
export async function removeCart(id: string) {
  await api('/orders/cart/' + encode(id), { method: 'DELETE' });
  invalidate('cart', 'cart-detail');
}

export async function addToCart(input: {
  ref: ItemRef;
  variantId: string | null;
  qty: number;
  price: number;
  version?: number;
}) {
  await putCart(toCartLine(input, input.price));
  interestChanged();
}

type CheckoutBody = { addressId: string; items: ReturnType<typeof toCartLine>[] };

export async function previewOrder(body: CheckoutBody): Promise<OrderPreview> {
  return orderPreviewSchema.parse(await api('/orders/preview', { method: 'POST', body }));
}

// Khóa giữ theo (đường dẫn, nội dung): mất mạng rồi bấm lại không tạo việc thứ hai.
const keys = new Map<string, string>();
async function post(path: string, body?: unknown) {
  const signature = path + JSON.stringify(body ?? null);
  const key = keys.get(signature) ?? randomUUID();
  keys.set(signature, key);
  try {
    const result = await api(path, { method: 'POST', body, idempotencyKey: key });
    keys.delete(signature);
    return result;
  } catch (e) {
    // Server đã từ chối hẳn thì lần sau là việc mới.
    if (e instanceof ApiError && shouldDiscardPaymentKey(e.status, e.code)) keys.delete(signature);
    throw e;
  }
}

export async function checkout(body: CheckoutBody) {
  const order = purchaseOrderSchema.parse(await post('/orders', body));
  invalidate('cart', 'cart-detail', 'purchases');
  return order;
}
export async function listPurchases() {
  return z.array(purchaseOrderSchema).parse(await api('/orders/purchases'));
}
export async function getPurchase(id: string) {
  return purchaseOrderSchema.parse(await api('/orders/purchases/' + encode(id)));
}
/** Lượt trả tiền đã có kết quả (thành công, thất bại, hủy), để bản web tự đóng cửa sổ cổng. */
export const isOrderSettled = async (id: string) =>
  (await getPurchase(id)).paymentStatus !== 'PENDING';
// Các thao tác dưới đây dùng id đơn con.
export async function cancelOrder(id: string) {
  await post(`/orders/purchases/${encode(id)}/cancel`);
}
export async function confirmReceived(id: string) {
  await post(`/orders/purchases/${encode(id)}/confirm`);
}
export async function reviewOrder(id: string, body: OrderReviewInput) {
  await post(`/orders/purchases/${encode(id)}/review`, body);
}
export async function openReturn(id: string, body: OpenReturn) {
  await post(`/orders/purchases/${encode(id)}/returns`, body);
}
export async function uploadReturnPhoto(body: FormData) {
  return z
    .object({ photoKey: z.string() })
    .parse(await api('/orders/photos', { method: 'POST', body })).photoKey;
}

export async function listSales() {
  return z.array(sellerOrderViewSchema).parse(await api('/orders/sales'));
}
export async function getSale(id: string) {
  return sellerOrderViewSchema.parse(await api('/orders/sales/' + encode(id)));
}
export async function handover(id: string) {
  await post(`/orders/sales/${encode(id)}/handover`);
}
export async function replyReturn(id: string, body: ReturnReply) {
  await post(`/orders/sales/${encode(id)}/returns`, body);
}
