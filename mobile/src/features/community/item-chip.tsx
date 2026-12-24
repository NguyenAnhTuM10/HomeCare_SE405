/** Thẻ món đồ gắn vào bài, video hoặc tin nhắn: ảnh, tên, giá và nút Xem. Món của người đang xem thì ghi rõ. */
import type { MarketItemCard } from '@homecare/shared';
import { Package } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { AuthImage } from '@/components/AuthImage';
import { Icon, Radius, Spacing, T, useTheme } from '@/ui';
import { mediaSource } from '@/lib/media';
import { money } from '@/features/social/social-logic';

export function ItemChip({ item, onPress }: { item: MarketItemCard; onPress?: () => void }) {
  const theme = useTheme();
  const gone = item.availability === 'UNAVAILABLE';
  const price = item.price === null ? null : money(item.price);
  const note =
    item.availability === 'SOLD'
      ? 'Đã hết'
      : item.availability === 'HELD'
        ? 'Đang có người mua'
        : null;
  return (
    <Pressable
      accessibilityRole={onPress && !gone ? 'button' : undefined}
      accessibilityLabel={gone ? 'Món không còn bán' : `Xem ${item.title}, ${price}`}
      disabled={!onPress || gone}
      onPress={onPress}
      style={[styles.chip, { backgroundColor: theme.primarySoft }]}
    >
      <View style={[styles.photo, { backgroundColor: theme.card }]}>
        {item.photoPath ? (
          <AuthImage source={mediaSource(item.photoPath)} style={styles.photo} />
        ) : (
          <Icon icon={Package} color="primary" />
        )}
      </View>
      <View style={styles.text}>
        <T kind="bodyBold" color="questionText" numberOfLines={1}>
          {gone ? 'Món này không còn bán' : item.title}
        </T>
        {!gone && (
          <T kind="bodyBold" color="questionText" numberOfLines={1}>
            {price}
            {note ? ` · ${note}` : ''}
          </T>
        )}
      </View>
      {onPress && !gone && (
        <T kind="bodyBold" color="primary">
          {item.isMine ? 'Món của bạn' : 'Xem'}
        </T>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 72,
    borderRadius: Radius.md,
    padding: Spacing.two,
    paddingRight: Spacing.three,
  },
  photo: {
    width: 56,
    height: 56,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  text: { flex: 1 },
});
