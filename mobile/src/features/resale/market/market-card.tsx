/**
 * Thẻ xem trước tin đăng bán ở bước cuối của form (spec mục 11): ảnh là thứ nổi nhất, rồi tới giá, tên, xếp loại, nơi bán.
 */
import { Text, View } from 'react-native';
import { AuthImage } from '@/components/AuthImage';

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
