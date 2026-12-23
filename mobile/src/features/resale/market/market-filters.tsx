/**
 * Bộ lọc của trang mua: hàng chip loại máy, xếp loại; bảng mở thêm giá và quận (spec mục 7).
 * Chỉ báo bộ lọc mới khi người dùng bấm Áp dụng, để gõ giá không gọi API từng ký tự.
 */
import { RESALE_CATEGORIES, RESALE_MARKET_GRADES, RESALE_PRICE_MAX } from '@homecare/shared';
import { useState } from 'react';
import { View } from 'react-native';
import {
  BookingButton,
  BookingChip,
  BookingField,
  BookingNotice,
} from '@/features/customer/booking/booking-controls';
import { categoryLabels } from '../listing-state';
import { marketGradeLabels, priceFilterError, type MarketFilters } from './market-state';

export function MarketFilterBar({
  filters,
  onChange,
}: {
  filters: MarketFilters;
  onChange: (next: MarketFilters) => void;
}) {
  // Bản nháp của bảng mở thêm; null là bảng đang đóng.
  const [draft, setDraft] = useState<MarketFilters | null>(null);
  const error = draft && priceFilterError(draft);
  const narrowed = !!(filters.minPrice || filters.maxPrice || filters.district);
  // Chip áp dụng ngay, giữ nguyên chữ đang gõ dở trong bảng.
  const choose = (change: Partial<MarketFilters>) => {
    onChange({ ...filters, ...change });
    setDraft((value) => value && { ...value, ...change });
  };
  const edit = (change: Partial<MarketFilters>) =>
    setDraft((value) => value && { ...value, ...change });
  const priceLength = String(RESALE_PRICE_MAX).length;

  return (
    <View className="gap-3">
      <View className="flex-row flex-wrap gap-2">
        {RESALE_CATEGORIES.map((category) => (
          <BookingChip
            key={category}
            title={categoryLabels[category]}
            selected={filters.category === category}
            onPress={() =>
              choose({ category: filters.category === category ? undefined : category })
            }
          />
        ))}
        {RESALE_MARKET_GRADES.map((grade) => (
          <BookingChip
            key={grade}
            title={marketGradeLabels[grade]}
            selected={filters.grade === grade}
            onPress={() => choose({ grade: filters.grade === grade ? undefined : grade })}
          />
        ))}
        <BookingChip
          title="Bộ lọc"
          selected={narrowed}
          onPress={() => setDraft(draft ? null : filters)}
        />
      </View>
      {draft && (
        <View className="gap-3 rounded-3xl border border-slate-200 bg-white p-4">
          <BookingField
            label="Giá từ (đồng)"
            value={draft.minPrice}
            onChangeText={(minPrice) => edit({ minPrice })}
            keyboardType="number-pad"
            maxLength={priceLength}
          />
          <BookingField
            label="Giá đến (đồng)"
            value={draft.maxPrice}
            onChangeText={(maxPrice) => edit({ maxPrice })}
            keyboardType="number-pad"
            maxLength={priceLength}
          />
          {error && <BookingNotice message={error} error />}
          <BookingField
            label="Quận/huyện"
            value={draft.district}
            onChangeText={(district) => edit({ district })}
            maxLength={100}
          />
          <BookingButton
            label="Áp dụng"
            disabled={!!error}
            onPress={() => {
              onChange(draft);
              setDraft(null);
            }}
          />
          <BookingButton
            label="Xóa giá và quận"
            variant="secondary"
            onPress={() => {
              onChange({ ...filters, minPrice: '', maxPrice: '', district: '' });
              setDraft(null);
            }}
          />
        </View>
      )}
    </View>
  );
}
