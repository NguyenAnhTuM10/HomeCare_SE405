// Dải nhóm hàng trên đầu chợ: ô tròn có icon, bấm lần nữa để bỏ chọn.
import { HOME_CATEGORIES, HOME_CATEGORY_LABELS, type HomeCategory } from '@homecare/shared';
import {
  AirVent,
  CookingPot,
  Lamp,
  Plug,
  Refrigerator,
  Sofa,
  SprayCan,
  WashingMachine,
  type LucideIcon,
} from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { feel, Icon, Radius, Spacing, T, useTheme } from '@/ui';

export const categoryIcons: Record<HomeCategory, LucideIcon> = {
  WASHER: WashingMachine,
  FRIDGE: Refrigerator,
  AIRCON: AirVent,
  FURNITURE: Sofa,
  KITCHEN: CookingPot,
  SMALL_ELECTRIC: Plug,
  CLEANING: SprayCan,
  DECOR: Lamp,
};

export function CategoryTiles({
  value,
  onChange,
}: {
  value?: HomeCategory;
  onChange: (value?: HomeCategory) => void;
}) {
  const theme = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
    >
      {HOME_CATEGORIES.map((category) => {
        const on = value === category;
        return (
          <Pressable
            key={category}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={HOME_CATEGORY_LABELS[category]}
            onPress={() => {
              feel('select');
              onChange(on ? undefined : category);
            }}
            style={styles.item}
          >
            <View
              style={[
                styles.circle,
                {
                  backgroundColor: on ? theme.primary : theme.primarySoft,
                },
              ]}
            >
              <Icon icon={categoryIcons[category]} size="lg" color={on ? 'onPrimary' : 'primary'} />
            </View>
            <T kind="small" color={on ? 'primary' : 'text'} style={styles.label} numberOfLines={2}>
              {HOME_CATEGORY_LABELS[category]}
            </T>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: Spacing.two, paddingHorizontal: Spacing.three },
  item: { width: 76, alignItems: 'center', gap: Spacing.one, minHeight: 48 },
  circle: {
    width: 64,
    height: 64,
    borderRadius: Radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { textAlign: 'center' },
});
