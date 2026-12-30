/** Dải món cùng loại để xem tiếp (trang bài có gắn món, giỏ hàng). Không có gì hoặc lỗi thì không chiếm chỗ. */
import type { ItemRef } from '@homecare/shared';
import { ScrollView, StyleSheet, View } from 'react-native';

import { useLoad } from '@/lib/query';
import { Spacing, T } from '@/ui';
import { ItemTile } from './item-tile';
import { getRelated } from './market-api';

export function RelatedStrip({ title, item }: { title: string; item: ItemRef }) {
  const related = useLoad(`related:${item.kind}:${item.id}`, () => getRelated(item));
  if (related.error || !related.data?.length) return null;
  return (
    <View style={styles.box}>
      <T kind="heading" accessibilityRole="header">
        {title}
      </T>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        {related.data.map((card) => (
          <View key={`${card.ref.kind}:${card.ref.id}`} style={styles.item}>
            <ItemTile card={card} />
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.two },
  row: { gap: Spacing.three },
  item: { width: 168 },
});
