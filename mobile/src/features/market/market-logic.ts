// Luật thuần của phần Chợ: dựng chuỗi truy vấn, kiểm khoảng giá, chữ giá, nhãn món và đường dẫn tới món.
// Không import React hay API để test được bằng jest.
import {
  HOME_CATEGORY_LABELS,
  type ForYouReason,
  type HomeCategory,
  type ItemBadge,
  type ItemRef,
  type MarketItemCard,
  type MARKET_SORTS,
} from '@homecare/shared';

/** FOR_YOU là cách xếp mặc định, server xếp riêng cho từng người (spec market mục 8). */
export type MarketSort = 'FOR_YOU' | (typeof MARKET_SORTS)[number];
export type Condition = 'ALL' | 'NEW' | 'USED';

export interface MarketFilters {
  condition: Condition;
  category?: HomeCategory;
  q: string;
  minPrice: string;
  maxPrice: string;
  sort: MarketSort;
}

export const emptyFilters: MarketFilters = {
  condition: 'ALL',
  q: '',
  minPrice: '',
  maxPrice: '',
  sort: 'FOR_YOU',
};

export const conditionLabels: Record<Condition, string> = {
  ALL: 'Tất cả',
  NEW: 'Đồ mới',
  USED: 'Đồ cũ',
};
export const sortLabels: Record<MarketSort, string> = {
  FOR_YOU: 'Dành cho bạn',
  NEWEST: 'Mới đăng',
  PRICE_ASC: 'Giá thấp trước',
  PRICE_DESC: 'Giá cao trước',
  COMMISSION_DESC: 'Hoa hồng cao',
};
export const badgeLabels: Record<ItemBadge, string> = {
  NEW: 'Đồ mới',
  INSPECTED: 'Đã kiểm định',
  SELF_DECLARED: 'Người bán tự khai',
};

export const vnd = (value: number) => value.toLocaleString('vi-VN') + 'đ';

/** Sản phẩm nhiều phân loại khác giá thì ghi "từ". */
export function priceText(price: number | null, priceMax?: number | null) {
  if (price === null) return '';
  return priceMax && priceMax > price ? `Từ ${vnd(price)}` : vnd(price);
}

/** Câu báo lỗi khoảng giá; rỗng là hợp lệ. */
export function priceRangeError(min: string, max: string) {
  const valid = (v: string) => v === '' || /^\d{1,9}$/.test(v);
  if (!valid(min) || !valid(max)) return 'Giá chỉ gồm chữ số, ví dụ 500000';
  if (min && max && Number(min) > Number(max)) return 'Giá thấp nhất đang lớn hơn giá cao nhất';
  return '';
}

/** Đang tìm chữ hoặc lọc giá là đã biết mình muốn gì: trả đúng kết quả, không chen gợi ý. */
export const isForYou = ({ sort, q, minPrice, maxPrice }: MarketFilters) =>
  sort === 'FOR_YOU' && !q.trim() && !minPrice && !maxPrice;

/** Vì sao thấy món này, nói bằng lời của người xem. */
export function reasonText(
  reason: ForYouReason,
  category: HomeCategory | null,
  about: string | null = null,
) {
  return {
    SIMILAR: about ? `Giống ${about}` : '',
    INTEREST: category ? `Vì bạn quan tâm ${HOME_CATEGORY_LABELS[category].toLowerCase()}` : '',
    FOLLOWING: 'Từ người bạn theo dõi',
    NEARBY: 'Ở gần bạn',
    POPULAR: 'Nhiều người mua',
    NEW: 'Mới đăng',
  }[reason];
}

/** Đường dẫn kèm bộ lọc, tính từ `/market`: danh sách gợi ý riêng hoặc danh sách chung. */
export function marketSearch(filters: MarketFilters, cursor?: string | null) {
  const params: [string, string | undefined][] = [
    ['condition', filters.condition],
    ['category', filters.category],
    ['q', filters.q.trim().slice(0, 80) || undefined],
    ['minPrice', filters.minPrice || undefined],
    ['maxPrice', filters.maxPrice || undefined],
    ['sort', isForYou(filters) ? undefined : filters.sort === 'FOR_YOU' ? 'NEWEST' : filters.sort],
    ['cursor', cursor ?? undefined],
  ];
  return (
    (isForYou(filters) ? '/for-you?' : '/items?') +
    params
      .filter((p): p is [string, string] => p[1] !== undefined)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&')
  );
}

/** Lý do món không mua được; null là mua được. */
export function availabilityLabel(card: Pick<MarketItemCard, 'availability'>) {
  return {
    AVAILABLE: null,
    HELD: 'Đang có người trả tiền',
    SOLD: 'Đã bán',
    UNAVAILABLE: 'Không còn bán',
  }[card.availability];
}

/** Trang chi tiết dùng chung cho chợ, bài viết và Trưng bày. */
export const itemHref = (ref: ItemRef) =>
  ({
    pathname: '/customer/market/item/[kind]/[id]',
    params: { kind: ref.kind, id: ref.id },
  }) as const;

/** Màn đăng bài gắn món (phần Cộng đồng). */
export const composeHref = (ref: ItemRef) =>
  ({ pathname: '/customer/community/new', params: { kind: ref.kind, id: ref.id } }) as const;

/** Người giới thiệu nhận bao nhiêu khi bán một món giá này (làm tròn xuống, mục 5.3). */
export const commissionAmount = (price: number, percent: number) =>
  Math.floor((price * percent) / 100);
