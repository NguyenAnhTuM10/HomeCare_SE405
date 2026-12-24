/**
 * Chọn món để giới thiệu (kiểu trung tâm tiếp thị liên kết): món cho phép giới thiệu, sắp theo hoa hồng,
 * hiện phần trăm, số tiền và nút thêm vào Trưng bày (spec market mục 4.3, 5.3).
 */
import { itemRefKey, type MarketItemCard } from '@homecare/shared';
import { Plus } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  Screen,
  ScreenHeader,
  sound,
  Spacing,
  T,
  useGoBack,
} from '@/ui';
import { communityHref, useCommunityBase } from '@/features/community/base';
import { ItemChip } from '@/features/community/item-chip';
import { useCommunityPage } from '@/features/community/use-community-page';
import { openItem } from './open-item';
import { addShowcase, listAffiliateItems, socialError } from './social-api';
import { commissionLine } from './social-logic';

export function AffiliateScreen() {
  const base = useCommunityBase();
  const back = useGoBack(communityHref(base, 'affiliate'));
  const [q, setQ] = useState('');
  const [added, setAdded] = useState<string[]>([]);
  const [error, setError] = useState('');
  const search = q.trim();
  const load = useCallback(
    async (cursor: string | undefined, signal: AbortSignal) => {
      const page = await listAffiliateItems(search || undefined, cursor, signal);
      return {
        nextCursor: page.nextCursor,
        items: page.items
          .filter((card) => !card.isMine)
          .map((card) => ({ id: itemRefKey(card.ref), card })),
      };
    },
    [search],
  );
  const page = useCommunityPage('affiliate:' + search, load);

  async function add(card: MarketItemCard) {
    const key = itemRefKey(card.ref);
    setError('');
    setAdded((old) => [...old, key]);
    try {
      await addShowcase(card.ref);
      sound('add');
    } catch (cause) {
      setAdded((old) => old.filter((value) => value !== key));
      setError(socialError(cause));
    }
  }

  return (
    <Screen scroll={false} header={<ScreenHeader title="Chọn món giới thiệu" onBack={back} />}>
      <Field label="Tìm món" value={q} onChangeText={setQ} maxLength={80} />
      {!!error && <T color="warning">{error}</T>}
      <FlatList
        data={page.items}
        keyExtractor={(entry) => entry.id}
        contentContainerStyle={styles.list}
        onEndReached={page.more}
        renderItem={({ item: { id, card } }) => (
          <Card>
            <ItemChip
              item={card}
              onPress={base === '/customer/community' ? () => void openItem(card.ref) : undefined}
            />
            <View>
              <T kind="bodyBold" color="success">
                Hoa hồng {card.ref.kind === 'LISTING' ? 1 : card.commissionPercent}%
              </T>
              <T kind="small" color="textSecondary">
                {commissionLine(card)}
              </T>
            </View>
            <Button
              variant="secondary"
              icon={Plus}
              label={added.includes(id) ? 'Đã trưng bày' : 'Thêm vào Trưng bày'}
              disabled={added.includes(id)}
              onPress={() => void add(card)}
            />
          </Card>
        )}
        ListEmptyComponent={
          page.loading ? (
            <LoadingState label="Đang tải món" />
          ) : page.error ? undefined : (
            <EmptyState title="Chưa có món nào khớp" line="Thử từ khóa khác nhé." />
          )
        }
        ListFooterComponent={
          page.error ? <ErrorState error={page.cause} onRetry={page.retry} /> : undefined
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ list: { gap: Spacing.three, paddingBottom: Spacing.four } });
