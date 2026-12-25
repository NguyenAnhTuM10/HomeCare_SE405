/** Thanh 4 chặng của một tin đồ cũ: Hồ sơ → Kiểm định → Đặt giá → Đang bán (spec mục 4.1, 5). */
import { Text, View } from 'react-native';
import { progressStages } from './listing-state';

export function ListingProgress({ current }: { current: number }) {
  return (
    <View
      accessible
      accessibilityLabel={`Chặng ${current + 1} trên 4: ${progressStages[current]}`}
      className="flex-row gap-2"
    >
      {progressStages.map((stage, index) => (
        <View key={stage} className="flex-1 gap-1">
          <View
            className={
              'h-1.5 rounded-full ' + (index <= current ? 'bg-indigo-600' : 'bg-slate-200')
            }
          />
          <Text
            className={
              'text-center text-xs ' +
              (index === current ? 'font-bold text-indigo-700' : 'text-slate-600')
            }
          >
            {stage}
          </Text>
        </View>
      ))}
    </View>
  );
}
