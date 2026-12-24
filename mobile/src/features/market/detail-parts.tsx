// Phần dùng chung của hai trang chi tiết: ảnh lướt, khối "món cùng loại", trạng thái đã bán hoặc bị ẩn.
import type { ItemRef, MarketAlternatives, MarketItemCard } from '@homecare/shared';
import { itemRefKey } from '@homecare/shared';
import { router } from 'expo-router';
import { ShoppingCart } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import {
  Button,
  EmptyState,
  ErrorState,
  IconButton,
  LoadingState,
  MaxContentWidth,
  Radius,
  Screen,
  ScreenHeader,
  Spacing,
  T,
} from '@/ui';
import { getCart } from '../orders/orders-api';
import { ItemPhoto, ItemTile } from './item-tile';
import { getAlternatives, getItemCard } from './market-api';
import { availabilityLabel } from './market-logic';
import { useResource } from './use-resource';

/** Nút giỏ kèm số ở đầu trang chi tiết. */
export function CartButton({ version }: { version?: number }) {
  // `version` đổi sau khi thêm món để đếm lại.
  const load = useCallback(() => {
    void version;
    return getCart();
  }, [version]);
  const cart = useResource(load);
  return (
    <IconButton
      icon={ShoppingCart}
      label="Giỏ hàng"
      badge={cart.data?.length}
      onPress={() => router.push('/customer/market/cart')}
    />
  );
}

export function Gallery({ paths, title }: { paths: (string | null)[]; title: string }) {
  const { width } = useWindowDimensions();
  const size = Math.min(width, MaxContentWidth) - Spacing.three * 2;
  const [index, setIndex] = useState(0);
  const list = paths.length ? paths : [null];
  return (
    <View style={{ gap: Spacing.one }}>
      <ScrollView
        horizontal
        snapToInterval={size + Spacing.two}
        decelerationRate="fast"
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / (size + Spacing.two)))}
        contentContainerStyle={{ gap: Spacing.two }}
      >
        {list.map((path, i) => (
          <ItemPhoto
            key={path ?? i}
            path={path}
            label={`Ảnh ${title} ${i + 1} trên ${list.length}`}
            style={[styles.hero, { width: size }]}
          />
        ))}
      </ScrollView>
      {list.length > 1 ? (
        <T kind="small" color="textSecondary" style={styles.center}>
          {Math.min(index + 1, list.length)}/{list.length}
        </T>
      ) : null}
    </View>
  );
}

export function Similar({ title, cards }: { title: string; cards: MarketItemCard[] }) {
  if (!cards.length) return null;
  return (
    <View style={{ gap: Spacing.two }}>
      <T kind="heading">{title}</T>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.row}>
          {cards.map((card) => (
            <View key={itemRefKey(card.ref)} style={styles.tile}>
              <ItemTile card={card} />
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

export const similarCards = (a?: MarketAlternatives) =>
  a ? [a.buyNew, a.buyUsed, ...a.similar].filter((c): c is MarketItemCard => !!c) : [];

/** Món không còn đọc được (đã bán, ẩn, treo): nói đúng trạng thái và gợi ý món cùng loại. */
export function GoneItem({ itemRef, onBack }: { itemRef: ItemRef; onBack: () => void }) {
  const { kind, id } = itemRef;
  const load = useCallback(async () => {
    const ref: ItemRef = { kind, id };
    const [card, alternatives] = await Promise.all([
      getItemCard(ref),
      getAlternatives(ref).catch(() => undefined),
    ]);
    return { card, alternatives };
  }, [kind, id]);
  const state = useResource(load);
  return (
    <Screen header={<ScreenHeader title="Chi tiết" onBack={onBack} />}>
      {!state.data ? (
        state.error ? (
          <ErrorState error={state.error} onRetry={state.reload} />
        ) : (
          <LoadingState />
        )
      ) : (
        <>
          <EmptyState
            mood="think"
            title={availabilityLabel(state.data.card) ?? 'Món này không còn hiển thị'}
            line="Bạn xem thử món cùng loại nhé."
          >
            <Button label="Về chợ" onPress={() => router.dismissTo('/customer/market')} />
          </EmptyState>
          <Similar title="Món cùng loại" cards={similarCards(state.data.alternatives)} />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { height: 260, borderRadius: Radius.lg },
  center: { textAlign: 'center' },
  row: { flexDirection: 'row', gap: Spacing.three, paddingBottom: Spacing.two },
  tile: { width: 168 },
});
