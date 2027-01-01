// Luật thuần của giỏ và đơn: so giỏ với dữ liệu mới nhất để báo rõ từng món, chữ trạng thái, chặng bản đồ.
// Không import React hay API để test được bằng jest.
import {
  sellerReturnFee,
  type CartLine,
  type MarketItemCard,
  type SellerOrderStatus,
  type SellerOrderView,
} from '@homecare/shared';

import { vnd } from '../market/market-logic';

/** Dòng giỏ kèm dữ liệu hiện tại của món. `version` là bản phân loại server kiểm lại lúc đặt. */
export interface CartEntry {
  id: string;
  ref: CartLine['ref'];
  variantId: string | null;
  variantLabel: string | null;
  qty: number;
  seenPrice: number;
  card: MarketItemCard;
  /** Giá đang bán của đúng phân loại (hoặc giá trả được đồng ý); null khi không còn bán. */
  price: number | null;
  /** Còn bao nhiêu; đồ cũ luôn 1. */
  stock: number;
  version?: number;
}

export type LineProblem =
  | { kind: 'gone'; message: string }
  | { kind: 'stock'; message: string; max: number }
  | { kind: 'price'; message: string; price: number };

export function lineProblem(entry: CartEntry): LineProblem | null {
  const { card, price, stock, qty, seenPrice } = entry;
  if (card.isMine) return { kind: 'gone', message: 'Đây là món của bạn' };
  if (card.availability === 'HELD')
    return { kind: 'gone', message: 'Đang có người trả tiền món này' };
  if (card.availability !== 'AVAILABLE' || price === null || stock < 1)
    return {
      kind: 'gone',
      message: card.availability === 'SOLD' || stock < 1 ? 'Hết hàng rồi' : 'Không còn bán',
    };
  if (stock < qty) return { kind: 'stock', message: `Chỉ còn ${stock} món`, max: stock };
  if (price !== seenPrice)
    return { kind: 'price', message: `Giá đã đổi: ${vnd(seenPrice)} thành ${vnd(price)}`, price };
  return null;
}

/** Dòng gửi đi đặt hàng. `seenPrice` là giá khách đang thấy. */
export function toCartLine(
  entry: Pick<CartEntry, 'ref' | 'variantId' | 'qty' | 'version'>,
  seenPrice: number,
): CartLine & { version?: number } {
  return {
    ref: entry.ref,
    variantId: entry.variantId,
    qty: entry.qty,
    seenPrice,
    ...(entry.variantId && entry.version ? { version: entry.version } : {}),
  };
}

export const statusLabels: Record<SellerOrderStatus, string> = {
  PENDING_PAYMENT: 'Chờ trả tiền',
  AWAITING_PICKUP: 'Chờ giao hàng',
  SHIPPING: 'Đang giao',
  DELIVERED: 'Đã giao tới',
  COMPLETED: 'Hoàn tất',
  CANCELLED: 'Đã hủy',
  RETURNED: 'Đã trả hàng',
};

export const ORDER_TABS = ['ALL', 'PAY', 'SHIP', 'DELIVERED', 'DONE', 'CLOSED'] as const;
export type OrderTab = (typeof ORDER_TABS)[number];
export const tabLabels: Record<OrderTab, string> = {
  ALL: 'Tất cả',
  PAY: 'Chờ trả tiền',
  SHIP: 'Đang tới',
  DELIVERED: 'Đã giao',
  DONE: 'Hoàn tất',
  CLOSED: 'Hủy, trả',
};
const tabStatuses: Record<OrderTab, SellerOrderStatus[] | null> = {
  ALL: null,
  PAY: ['PENDING_PAYMENT'],
  SHIP: ['AWAITING_PICKUP', 'SHIPPING'],
  DELIVERED: ['DELIVERED'],
  DONE: ['COMPLETED'],
  CLOSED: ['CANCELLED', 'RETURNED'],
};
export const inTab = (tab: OrderTab, status: SellerOrderStatus) =>
  tabStatuses[tab]?.includes(status) ?? true;

/** Câu trên đầu bản đồ. */
export function orderHeadline(order: Pick<SellerOrderView, 'status' | 'returnRequest'>) {
  if (order.returnRequest && !['REJECTED', 'REFUNDED'].includes(order.returnRequest.status))
    return 'Yêu cầu trả hàng đang được xử lý';
  return {
    PENDING_PAYMENT: 'Đơn đang chờ bạn trả tiền',
    AWAITING_PICKUP: 'Người bán đang chuẩn bị hàng',
    SHIPPING: 'Hàng đang tới nhà bạn',
    DELIVERED: 'Hàng đã tới, bạn kiểm thử nhé',
    COMPLETED: 'Đơn đã xong',
    CANCELLED: 'Đơn đã hủy',
    RETURNED: 'Hàng đã trả lại',
  }[order.status];
}

export type StopState = 'done' | 'now' | 'todo';

/** 4 chặng trên bản đồ: trả tiền, hãng lấy hàng, đang giao, nhận ở nhà. */
export function mapStops(status: SellerOrderStatus, stages: string[]): StopState[] {
  const picked = stages.includes('PICKED_UP');
  const current =
    status === 'PENDING_PAYMENT'
      ? 0
      : status === 'AWAITING_PICKUP'
        ? 1
        : status === 'SHIPPING'
          ? picked && stages.includes('IN_TRANSIT')
            ? 2
            : 1
          : status === 'DELIVERED'
            ? 3
            : 4;
  return [0, 1, 2, 3].map((i) => (i < current ? 'done' : i === current ? 'now' : 'todo'));
}

export const returnReasonLabels = {
  WRONG_ITEM: 'Giao sai món',
  COUNTERFEIT: 'Hàng giả',
  DEFECT: 'Hàng bị lỗi',
  DAMAGED_IN_TRANSIT: 'Hỏng khi giao',
  CHANGE_OF_MIND: 'Mình đổi ý',
} as const;

export const returnStatusLabels = {
  OPEN: 'Chờ người bán trả lời',
  REVIEWING: 'HomeCare đang xem xét',
  RETURNING: 'Đang gửi hàng về',
  REFUNDING: 'Đang hoàn tiền',
  REFUNDED: 'Đã hoàn tiền',
  REJECTED: 'Không được chấp nhận',
} as const;

/** Nói với người bán ai chịu phí giao của lần trả này, trước khi họ đồng ý (market.md mục 6). */
export function returnCostLine({
  returnRequest,
  shipping,
}: Pick<SellerOrderView, 'returnRequest' | 'shipping'>): string | null {
  if (!returnRequest || returnRequest.status === 'REJECTED') return null;
  const fee = sellerReturnFee(returnRequest.reason, shipping);
  if (!fee) return 'Bạn không phải chịu phí giao của lần trả này.';
  return returnRequest.status === 'REFUNDING' || returnRequest.status === 'REFUNDED'
    ? `Đã trừ ${vnd(fee)} phí giao hai chiều vào Ví của bạn.`
    : `Nếu nhận lại hàng, bạn chịu ${vnd(fee)} phí giao hai chiều, trừ vào Ví.`;
}

/** Còn trong hạn báo lỗi và chưa có yêu cầu. */
export function canReturn(
  order: Pick<SellerOrderView, 'status' | 'reportUntil' | 'returnRequest'>,
  now = Date.now(),
) {
  return (
    order.status === 'DELIVERED' &&
    !order.returnRequest &&
    !!order.reportUntil &&
    now < Date.parse(order.reportUntil)
  );
}

export const needsInstaller = (order: Pick<SellerOrderView, 'status' | 'items'>) =>
  (order.status === 'DELIVERED' || order.status === 'COMPLETED') &&
  order.items.some((i) => i.category === 'WASHER' || i.category === 'AIRCON');

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
