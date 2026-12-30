// Màn Chợ: ô tìm, nhóm hàng, Tất cả / Đồ mới / Đồ cũ, lọc và sắp xếp, lưới thẻ cuộn vô hạn, nút giỏ có số.
import { itemRefKey, type ItemRef } from '@homecare/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { Package, ShoppingCart, SlidersHorizontal, Store } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { getCart } from '@/features/orders/orders-api';
import {
  Button,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  LoadingState,
  MaxContentWidth,
  Spacing,
  T,
  useTheme,
} from '@/ui';
import { CategoryTiles } from './category-tiles';
import { FilterSheet } from './filter-sheet';
import { ItemTile } from './item-tile';
import { dismissItem, listMarket, type FeedItem } from './market-api';
import {
  conditionLabels,
  emptyFilters,
  isForYou,
  marketSearch,
  reasonText,
  type Condition,
  type MarketFilters,
} from './market-logic';
import { useLoad } from '@/lib/query';

const CONDITIONS = ['ALL', 'NEW', 'USED'] as const;

type Page = { items: FeedItem[]; cursor: string | null };

export default function MarketScreen() {
  const theme = useTheme();
  // Đường dẫn đồ cũ cũ chuyển tới đây với ?condition=USED.
  const params = useLocalSearchParams<{ condition?: string }>();
  const fromLink = CONDITIONS.find((c) => c === params.condition);
  const [filters, setFilters] = useState<MarketFilters>(emptyFilters);
  const [seen, setSeen] = useState<Condition>();
  if (fromLink !== seen) {
    setSeen(fromLink);
    if (fromLink) setFilters({ ...emptyFilters, condition: fromLink });
  }
  const [query, setQuery] = useState('');
  useEffect(() => {
    // Chờ ngừng gõ rồi mới tìm.
    const timer = setTimeout(
      () => setFilters((f) => (f.q === query ? f : { ...f, q: query })),
      350,
    );
    return () => clearTimeout(timer);
  }, [query]);
  const [sheet, setSheet] = useState(false);
  const feed = useFeed(filters);
  const cart = useLoad('cart', getCart);
  const count = cart.data?.length ?? 0;
  // Cất ngay món vừa bấm "Không quan tâm"; server nhớ nên lần xếp sau cũng không đưa lại.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const dismiss = (ref: ItemRef) => {
    setGone((keys) => new Set(keys).add(itemRefKey(ref)));
    return dismissItem(ref);
  };

  const header = (
    <View style={styles.header}>
      <CategoryTiles
        value={filters.category}
        onChange={(category) => setFilters({ ...filters, category })}
      />
      <View style={styles.chips} accessibilityRole="radiogroup">
        {CONDITIONS.map((c) => (
          <Chip
            key={c}
            label={conditionLabels[c]}
            active={filters.condition === c}
            onPress={() => setFilters({ ...filters, condition: c })}
          />
        ))}
        <View style={styles.flex} />
        <IconButton
          icon={SlidersHorizontal}
          label="Lọc giá và sắp xếp"
          onPress={() => setSheet(true)}
          color={
            filters.minPrice || filters.maxPrice || filters.sort !== 'FOR_YOU'
              ? 'primary'
              : 'textSecondary'
          }
        />
      </View>
      {isForYou(filters) ? (
        <T kind="heading" accessibilityRole="header" style={styles.title}>
          Dành cho bạn
        </T>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: theme.background }]}
      edges={['top', 'left', 'right']}
    >
      <View style={styles.inner}>
        <View style={styles.top}>
          <View style={styles.flex}>
            <Field
              accessibilityLabel="Tìm đồ cho nhà cửa"
              placeholder="Tìm đồ cho nhà cửa…"
              value={query}
              onChangeText={setQuery}
              returnKeyType="search"
              maxLength={80}
            />
          </View>
          <IconButton
            icon={Package}
            label="Đơn mua"
            onPress={() => router.push('/customer/market/orders')}
          />
          <IconButton
            icon={Store}
            label="Bán hàng"
            onPress={() => router.push('/customer/market/selling')}
          />
          <IconButton
            icon={ShoppingCart}
            label="Giỏ hàng"
            badge={count}
            onPress={() => router.push('/customer/market/cart')}
          />
        </View>
        <FlatList
          data={(feed.page?.items ?? []).filter(({ card }) => !gone.has(itemRefKey(card.ref)))}
          keyExtractor={({ card }) => itemRefKey(card.ref)}
          numColumns={2}
          columnWrapperStyle={styles.column}
          contentContainerStyle={styles.list}
          ListHeaderComponent={header}
          renderItem={({ item: { card, reason, about } }) => (
            <ItemTile
              card={card}
              note={reason && reasonText(reason, card.category, about)}
              onDismiss={reason && (() => void dismiss(card.ref))}
            />
          )}
          onEndReachedThreshold={0.4}
          onEndReached={feed.more}
          refreshControl={<RefreshControl refreshing={false} onRefresh={feed.reload} />}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            feed.error ? (
              <ErrorState error={feed.error} onRetry={feed.reload} />
            ) : !feed.page ? (
              <View style={styles.pad}>
                <LoadingState label="Đang tải chợ" rows={4} />
              </View>
            ) : (
              <EmptyState
                title="Chưa thấy món nào"
                line="Bạn thử bỏ bớt bộ lọc hoặc tìm bằng từ khác nhé."
              >
                <Button
                  label="Bỏ hết bộ lọc"
                  variant="secondary"
                  onPress={() => {
                    setQuery('');
                    setFilters(emptyFilters);
                  }}
                />
              </EmptyState>
            )
          }
          ListFooterComponent={
            feed.loadingMore ? (
              <ActivityIndicator color={theme.primary} accessibilityLabel="Đang tải thêm" />
            ) : feed.moreFailed ? (
              <View style={styles.pad}>
                <T kind="small" color="warning">
                  Chưa tải thêm được.
                </T>
                <Button label="Thử lại" variant="secondary" onPress={feed.more} />
              </View>
            ) : undefined
          }
        />
      </View>
      <FilterSheet
        open={sheet}
        filters={filters}
        onClose={() => setSheet(false)}
        onApply={(next) => {
          setSheet(false);
          setFilters(next);
        }}
      />
    </SafeAreaView>
  );
}

/** Trang đầu tải lại khi quay về; trang sau nối thêm bằng con trỏ server trả. */
function useFeed(filters: MarketFilters) {
  const search = marketSearch(filters);
  const first = useLoad(`market:${search}`, async () => ({
    search,
    ...(await listMarket(search)),
  }));
  const [extra, setExtra] = useState<{ search: string; page: Page }>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const busy = useRef(false);
  const base = first.data;
  // Giữ các trang đã cuộn khi quay lại từ trang chi tiết; đổi bộ lọc hoặc kéo làm mới thì bỏ.
  const added = extra && extra.search === base?.search ? extra.page : undefined;
  const firstKeys = new Set(base?.items.map((c) => itemRefKey(c.card.ref)));
  const page: Page | undefined = base && {
    items: [
      ...base.items,
      ...(added?.items ?? []).filter((c) => !firstKeys.has(itemRefKey(c.card.ref))),
    ],
    cursor: added ? added.cursor : base.nextCursor,
  };
  const reload = () => {
    setExtra(undefined);
    first.reload();
  };
  async function more() {
    if (!page?.cursor || busy.current || !base) return;
    busy.current = true;
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      const next = await listMarket(marketSearch(filters, page.cursor));
      const known = new Set(page.items.map((c) => itemRefKey(c.card.ref)));
      setExtra({
        search: base.search,
        page: {
          items: [
            ...(added?.items ?? []),
            ...next.items.filter((c) => !known.has(itemRefKey(c.card.ref))),
          ],
          cursor: next.nextCursor,
        },
      });
    } catch {
      setMoreFailed(true);
    } finally {
      busy.current = false;
      setLoadingMore(false);
    }
  }
  return { page, error: first.error, reload, more, loadingMore, moreFailed };
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  inner: { flex: 1, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: Spacing.three,
    paddingRight: Spacing.one,
    paddingVertical: Spacing.two,
  },
  header: { gap: Spacing.three, paddingBottom: Spacing.one },
  chips: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
  },
  title: { paddingHorizontal: Spacing.three },
  flex: { flex: 1 },
  list: { paddingBottom: Spacing.five, gap: Spacing.three },
  column: { gap: Spacing.three, paddingHorizontal: Spacing.three },
  pad: { padding: Spacing.three, gap: Spacing.two },
});
