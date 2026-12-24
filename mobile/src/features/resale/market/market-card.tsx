/**
 * Thẻ một tin trong trang mua (spec mục 4.2, 11): ảnh là thứ nổi nhất, rồi tới giá, tên, xếp loại, nơi bán.
 */
import type { ResaleMarketCard } from '@homecare/shared';
import { Pressable, Text, View } from 'react-native';
import { AuthImage } from '@/components/AuthImage';
import { resaleAmount } from '../listing-state';
import { listingPhotoSource } from '../resale-api';
import { marketGradeLabels, placeLabel, postedLabel } from './market-state';

export function MarketCard({ item, onPress }: { item: ResaleMarketCard; onPress: () => void }) {
  const name = item.brand + ' ' + item.model;
  const place = placeLabel({ ward: null, district: item.district, city: item.city });
  const posted = postedLabel(item.publishedAt);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        name,
        resaleAmount(item.askingPrice),
        marketGradeLabels[item.grade],
        place,
        posted,
      ]
        .filter(Boolean)
        .join(', ')}
      onPress={onPress}
      className="active:opacity-80"
    >
      <MarketCardView
        source={listingPhotoSource(item.id, item.photo)}
        price={resaleAmount(item.askingPrice)}
        name={name}
        grade={marketGradeLabels[item.grade]}
        meta={[place, posted].filter(Boolean).join(' · ')}
      />
    </Pressable>
  );
}

// Phần hiển thị của thẻ, nhận cả ảnh còn nằm trên máy để form đăng tin xem trước.
export function MarketCardView({
  source,
  price,
  name,
  grade,
  meta,
}: {
  source?: { uri: string; headers?: Record<string, string> };
  price: string;
  name: string;
  grade?: string;
  meta?: string;
}) {
  return (
    <View className="overflow-hidden rounded-3xl border border-slate-200 bg-white">
      <AuthImage source={source} className="aspect-[4/3] w-full bg-slate-100" />
      <View className="gap-2 p-4">
        <Text className="text-xl font-bold text-slate-950">{price}</Text>
        <Text className="text-base font-semibold text-slate-950">{name}</Text>
        {!!grade && (
          <View className="self-start rounded-full bg-emerald-50 px-3 py-1">
            <Text className="text-xs font-bold text-emerald-700">{grade}</Text>
          </View>
        )}
        {!!meta && <Text className="text-sm text-slate-500">{meta}</Text>}
      </View>
    </View>
  );
}
