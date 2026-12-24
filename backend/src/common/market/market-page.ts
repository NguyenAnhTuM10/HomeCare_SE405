/** Domain dùng chung: thứ tự và ranh giới phân trang của hai nguồn chợ. */
import type { HomeCategory, ItemRef, MarketItemCard, MarketQuery } from '@homecare/shared';

export type MarketSort = MarketQuery['sort'];
export type MarketKey = { ref: ItemRef; value: number };
/** `ownerId` chỉ dùng trong server để tra tên và publicId, không đi ra ngoài. */
export type MarketEntry = MarketKey & {
  card: MarketItemCard;
  modelKey: string | null;
  ownerId: string;
};
export type ModelMatch = { category: HomeCategory; modelKey: string; exclude?: string };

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
