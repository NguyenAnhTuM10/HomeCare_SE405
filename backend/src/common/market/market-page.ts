/** Domain dùng chung: thứ tự và ranh giới phân trang của hai nguồn chợ. */
import type { HomeCategory, ItemRef, MarketItemCard, MarketQuery } from '@homecare/shared';
import type { CommissionCut } from './commission';

export type MarketSort = MarketQuery['sort'];
export type MarketKey = { ref: ItemRef; value: number };
/** `ownerId` và `commissionCuts` chỉ dùng trong server, không đi ra ngoài. */
export type MarketEntry = MarketKey & {
  card: MarketItemCard;
  modelKey: string | null;
  ownerId: string;
  /** Các lần shop hạ hoa hồng trong 30 ngày qua; chỉ có khi đọc thẻ theo id. */
  commissionCuts: CommissionCut[];
};
export type ModelMatch = { category: HomeCategory; modelKey: string; exclude?: string };

/**
 * Một nguồn hàng của Chợ. [GoF: Adapter] Sản phẩm của shop và tin đồ cũ là hai bảng, hai luật hiển thị khác nhau; mỗi
 * bên tự đổi dữ liệu của mình về `MarketEntry` sau giao diện này, nên Chợ không cần biết món đến từ đâu.
 */
export interface MarketSource {
  /** Loại món nguồn này cung cấp, cũng là phần `kind` của `ItemRef`. */
  readonly kind: ItemRef['kind'];
  /** Theo đúng các id; món đã ẩn thì vắng mặt. */
  cards(ids: string[], viewerId: string | null): Promise<MarketEntry[]>;
  search(
    query: MarketQuery,
    cursor: MarketKey | null,
    viewerId: string | null,
    ownerId?: string,
  ): Promise<MarketEntry[]>;
  /** Món cùng hãng, cùng model đang mua được, rẻ trước. */
  sameModel(match: ModelMatch, viewerId: string | null): Promise<MarketEntry[]>;
}

export const ascending = (sort: MarketSort) => sort === 'PRICE_ASC';
export const direction = (sort: MarketSort) =>
  ascending(sort) ? ('asc' as const) : ('desc' as const);

export function compareEntries(sort: MarketSort, a: MarketKey, b: MarketKey) {
  return (
    (ascending(sort) ? a.value - b.value : b.value - a.value) ||
    a.ref.kind.localeCompare(b.ref.kind) ||
    b.ref.id.localeCompare(a.ref.id)
  );
}

export function boundary(sort: MarketSort, kind: ItemRef['kind'], cursor: MarketKey) {
  return {
    comparison: ascending(sort) ? ('gt' as const) : ('lt' as const),
    includeTie: kind >= cursor.ref.kind,
    tieId: kind === cursor.ref.kind ? cursor.ref.id : undefined,
  };
}

export function unavailableCard(ref: ItemRef): MarketItemCard {
  return {
    ref,
    availability: 'UNAVAILABLE',
    title: null,
    category: null,
    price: null,
    priceMax: null,
    photoPath: null,
    badge: null,
    seller: null,
    district: null,
    commissionPercent: null,
    soldCount: 0,
    isMine: false,
  };
}
