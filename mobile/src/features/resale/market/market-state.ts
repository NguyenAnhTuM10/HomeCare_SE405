/**
 * Luật thuần của trang mua: bộ lọc, gộp trang, nhãn hiển thị và câu báo lỗi (spec mục 4.2, 6.5, 7).
 * Không import React hay API để test được bằng jest.
 */
import {
  RESALE_PRICE_MAX,
  type ResaleCategory,
  type ResaleMarketCard,
  type ResaleMarketGrade,
} from '@homecare/shared';
import { resaleAmount } from '../listing-state';

export type MarketFilters = {
  category?: ResaleCategory;
  grade?: ResaleMarketGrade;
  // Chuỗi người dùng gõ; chỉ thành số khi hợp lệ.
  minPrice: string;
  maxPrice: string;
  district: string;
};

export const emptyFilters: MarketFilters = { minPrice: '', maxPrice: '', district: '' };

export const marketGradeLabels: Record<ResaleMarketGrade, string> = {
  GOOD: 'Đạt',
  FAIR: 'Đạt, có lỗi ngoại hình',
};

// Lỗi của ô giá để hiện ngay dưới ô; null khi hợp lệ hoặc để trống.
export function priceFilterError(filters: MarketFilters): string | null {
  const prices = [filters.minPrice.trim(), filters.maxPrice.trim()];
  if (prices.some((value) => !/^\d*$/.test(value))) return 'Giá chỉ gồm chữ số';
  if (prices.some((value) => Number(value) > RESALE_PRICE_MAX)) {
    return 'Giá tối đa là ' + resaleAmount(RESALE_PRICE_MAX);
  }
  const [min, max] = prices;
  if (min && max && Number(min) > Number(max)) return 'Giá từ không được lớn hơn giá đến';
  return null;
}

// Chuỗi query gồm dấu `?`, bỏ trường trống; rỗng khi không lọc và không có con trỏ.
export function marketSearch(filters: MarketFilters, cursor?: string | null): string {
  // Khoảng giá sai thì bỏ cả hai đầu, vì server từ chối cả yêu cầu (400).
  const priced = !priceFilterError(filters);
  const fields = [
    ['category', filters.category],
    ['grade', filters.grade],
    ['minPrice', priced ? filters.minPrice.trim() : ''],
    ['maxPrice', priced ? filters.maxPrice.trim() : ''],
    ['district', filters.district.trim()],
    ['cursor', cursor],
  ];
  const query = fields
    .filter(([, value]) => value)
    .map(([key, value]) => key + '=' + encodeURIComponent(value as string))
    .join('&');
  return query && '?' + query;
}

// Nối trang sau vào trang trước, bỏ tin trùng id vì có thể có tin mới chen vào giữa hai lần tải.
export function mergeMarketItems(
  previous: ResaleMarketCard[],
  next: ResaleMarketCard[],
): ResaleMarketCard[] {
  const byId = new Map(previous.map((item) => [item.id, item]));
  for (const item of next) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  return [...byId.values()];
}

// "Vừa đăng", "5 phút trước", "3 giờ trước", "2 ngày trước", quá 7 ngày thì ghi ngày.
export function postedLabel(publishedAt: string, now = Date.now()): string {
  // Đồng hồ máy chậm hơn server thì tuổi âm, vẫn coi là vừa đăng.
  const age = now - Date.parse(publishedAt);
  if (age < 60_000) return 'Vừa đăng';
  if (age < 3_600_000) return Math.floor(age / 60_000) + ' phút trước';
  if (age < 86_400_000) return Math.floor(age / 3_600_000) + ' giờ trước';
  if (age <= 7 * 86_400_000) return Math.floor(age / 86_400_000) + ' ngày trước';
  return new Date(publishedAt).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
}

// "Phường 1, Quận 7"; phần nào thiếu thì bỏ, thiếu cả hai thì dùng thành phố.
export function placeLabel(place: Pick<ResaleMarketCard, 'ward' | 'district' | 'city'>): string {
  return [place.ward, place.district].filter(Boolean).join(', ') || place.city || '';
}

export type MarketError = { kind: 'gone' | 'limit' | 'other'; message: string };

// Rẽ theo `code` của ApiError, không theo câu chữ: NOT_FOUND là tin không còn hiện, RATE_LIMITED là hết lượt.
export function marketError(cause: unknown): MarketError {
  // Nhận ApiError qua tên thay vì instanceof để không kéo api-client (mô-đun native) vào luật thuần.
  const error = cause instanceof Error && cause.name === 'ApiError' ? cause : null;
  const code = error && 'code' in error ? error.code : null;
  if (code === 'NOT_FOUND') return { kind: 'gone', message: 'Tin này không còn hiện nữa' };
  if (code === 'RATE_LIMITED') {
    return { kind: 'limit', message: 'Bạn đã xem số của 30 tin hôm nay, mai quay lại nhé' };
  }
  return { kind: 'other', message: error?.message ?? 'Có lỗi xảy ra. Vui lòng thử lại.' };
}
