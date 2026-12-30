// Ô món trong lưới chợ, gian hàng và "món cùng loại": ảnh, nhãn, giá, tên, người bán.
import type { MarketItemCard } from '@homecare/shared';
import { router } from 'expo-router';
import { ImageOff } from 'lucide-react-native';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { AuthImage } from '@/components/AuthImage';
import { feel, Icon, Press, Radius, softShadow, Spacing, T, Tag, useTheme } from '@/ui';
import { availabilityLabel, badgeLabels, itemHref, priceText } from './market-logic';
import { mediaSource } from '@/lib/media';

/** Ảnh món; không có ảnh (đã ẩn) thì ô nền kèm icon. */
export function ItemPhoto({
  path,
  label,
  style,
}: {
  path: string | null | undefined;
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const source = mediaSource(path);
  return (
    <View style={[styles.photo, { backgroundColor: theme.backgroundElement }, style]}>
      {source ? (
        <AuthImage
          source={source}
          accessibilityLabel={label}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
        />
      ) : (
        <Icon icon={ImageOff} color="textSecondary" />
      )}
    </View>
  );
}

export function ItemTile({
  card,
  note,
  onPress,
}: {
  card: MarketItemCard;
  /** Lý do gợi ý, ví dụ "Ở gần bạn". */
  note?: string;
  onPress?: () => void;
}) {
  const theme = useTheme();
  const gone = availabilityLabel(card);
  const price = priceText(card.price, card.priceMax);
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={[card.title ?? 'Món đã ẩn', price, gone, note].filter(Boolean).join(', ')}
      onPress={() => {
        feel('select');
        if (onPress) onPress();
        else router.push(itemHref(card.ref));
      }}
      style={[
        styles.tile,
        {
          backgroundColor: theme.card,
          borderColor: theme.border,
          boxShadow: softShadow(theme.shadow),
        },
      ]}
      pressedOpacity={0.85}
    >
      <ItemPhoto path={card.photoPath} style={styles.image} />
      {gone ? (
        <Tag label={gone} tone="neutral" />
      ) : card.badge ? (
        <Tag
          label={badgeLabels[card.badge]}
          tone={card.badge === 'INSPECTED' ? 'success' : 'neutral'}
        />
      ) : null}
      {price ? <T kind="heading">{price}</T> : null}
      <T kind="bodyBold" numberOfLines={2}>
        {card.title ?? 'Món không còn hiển thị'}
      </T>
      {card.seller ? (
        <T kind="small" color="textSecondary" numberOfLines={1}>
          {card.seller.name}
        </T>
      ) : null}
      {note ? (
        <T kind="small" color="primary" numberOfLines={2}>
          {note}
        </T>
      ) : null}
    </Press>
  );
}

const styles = StyleSheet.create({
  photo: {
    borderRadius: Radius.md,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tile: {
    flex: 1,
    borderWidth: 1,
    borderRadius: Radius.lg,
    padding: Spacing.two,
    gap: Spacing.one,
  },
  image: { width: '100%', aspectRatio: 1.2, marginBottom: Spacing.one },
});
