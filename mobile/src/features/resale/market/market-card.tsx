/**
 * Thẻ một tin trong trang mua (spec mục 4.2, 11): ảnh là thứ nổi nhất, rồi tới giá, tên, xếp loại, nơi bán.
 */
import type { ResaleMarketCard } from '@homecare/shared';
import { Image, Pressable, Text, View } from 'react-native';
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
      className="overflow-hidden rounded-3xl border border-slate-200 bg-white active:opacity-80"
    >
      <Image
        source={listingPhotoSource(item.id, item.photo)}
        className="aspect-[4/3] w-full bg-slate-100"
      />
      <View className="gap-2 p-4">
        <Text className="text-xl font-bold text-slate-950">{resaleAmount(item.askingPrice)}</Text>
        <Text className="text-base font-semibold text-slate-950">{name}</Text>
        <View className="self-start rounded-full bg-emerald-50 px-3 py-1">
          <Text className="text-xs font-bold text-emerald-700">
            {marketGradeLabels[item.grade]}
          </Text>
        </View>
        <Text className="text-sm text-slate-500">
          {[place, posted].filter(Boolean).join(' · ')}
        </Text>
      </View>
    </Pressable>
  );
}
