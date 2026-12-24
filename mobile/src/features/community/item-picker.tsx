/**
 * Chọn một món để gắn vào bài: từ chợ (chỉ món cho giới thiệu), từ Trưng bày, hoặc đồ mình đang bán.
 * Món của chính mình không có hoa hồng (spec market mục 5.2). Khách thường chọn món nào trên chợ cũng được, không có hoa hồng.
 */
import type { MarketItemCard } from '@homecare/shared';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AuthImage } from '@/components/AuthImage';
import { Chip, Field, Radius, Sheet, Spacing, T, useTheme } from '@/ui';
import { mediaSource } from '@/lib/media';
import {
  getMe,
  listAffiliateItems,
  listMarketItems,
  listMyShowcase,
  listSelling,
  socialError,
} from '@/features/social/social-api';
import { commissionLine, money } from '@/features/social/social-logic';
import { useIsCreator } from '@/features/social/use-creator';
import { useLoad } from '@/lib/query';

export type PickedItem = {
  ref: MarketItemCard['ref'];
  title: string;
  price: number | null;
  note: string;
  source?: { uri: string; headers?: Record<string, string> };
};

/** `creator`: chỉ người làm nội dung mới thấy tiền hoa hồng, người khác thấy tên người bán. */
export function pickedFromCard(card: MarketItemCard, creator: boolean): PickedItem {
  return {
    ref: card.ref,
    title: card.title ?? 'Món đồ',
    price: card.price,
    note: card.isMine
      ? 'Món của bạn, tiền bán về Ví'
      : creator
        ? (commissionLine(card) ?? 'Món này không có hoa hồng')
        : (card.seller?.name ?? 'Trên Chợ'),
    source: mediaSource(card.photoPath),
  };
}

type Tab = 'MARKET' | 'SHOWCASE' | 'MINE';

export function ItemPicker({
  onPick,
  onClose,
  commission = true,
}: {
  onPick: (item: PickedItem) => void;
  onClose: () => void;
  /** false ở bình luận và tin nhắn: chỉ cho nhau chỗ mua, không tính hoa hồng nên không nhắc tới. */
  commission?: boolean;
}) {
  const creator = useIsCreator() && commission;
  const [tab, setTab] = useState<Tab>('MARKET');
  const [q, setQ] = useState('');
  const search = q.trim();
  const list = useLoad(
    `pick:${creator}:${tab}:${tab === 'MARKET' ? search : ''}`,
    async (signal) => {
      if (tab === 'MARKET') {
        const page = creator
          ? await listAffiliateItems(search || undefined, undefined, signal)
          : await listMarketItems(search || undefined, signal);
        return page.items
          .filter((item) => !item.isMine)
          .map((card) => pickedFromCard(card, creator));
      }
      if (tab === 'SHOWCASE') {
        const page = await listMyShowcase(undefined, signal);
        return page.items
          .filter((entry) => entry.item.availability !== 'UNAVAILABLE')
          .map((entry) => pickedFromCard(entry.item, creator));
      }
      // Cả hàng mới của gian hàng lẫn tin đồ cũ.
      const { publicId } = await getMe(signal);
      return (await listSelling(publicId, undefined, signal)).items.map((card) =>
        pickedFromCard(card, creator),
      );
    },
  );

  return (
    <Sheet open title="Gắn món đồ" onClose={onClose}>
      <View style={styles.tabs}>
        <Chip label="Trên chợ" active={tab === 'MARKET'} onPress={() => setTab('MARKET')} />
        {creator ? (
          <Chip label="Trưng bày" active={tab === 'SHOWCASE'} onPress={() => setTab('SHOWCASE')} />
        ) : null}
        <Chip label="Đang bán" active={tab === 'MINE'} onPress={() => setTab('MINE')} />
      </View>
      {tab === 'MARKET' && <Field label="Tìm món" value={q} onChangeText={setQ} maxLength={80} />}
      {list.data?.map((item) => (
        <PickedRow
          key={`${item.ref.kind}:${item.ref.id}`}
          item={item}
          onPress={() => onPick(item)}
        />
      ))}
      {!!list.error && <T color="warning">{socialError(list.error)}</T>}
      {!list.data && !list.error && <T color="textSecondary">Đang tải…</T>}
      {list.data?.length === 0 && (
        <T color="textSecondary">
          {tab === 'MARKET' ? 'Không có món nào khớp.' : 'Chưa có món nào ở mục này.'}
        </T>
      )}
    </Sheet>
  );
}

export function PickedRow({ item, onPress }: { item: PickedItem; onPress?: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      disabled={!onPress}
      onPress={onPress}
      style={[styles.row, { backgroundColor: theme.primarySoft }]}
    >
      <AuthImage source={item.source} style={[styles.photo, { backgroundColor: theme.card }]} />
      <View style={styles.text}>
        <T kind="bodyBold" color="questionText" numberOfLines={1}>
          {item.title}
        </T>
        <T kind="bodyBold" color="questionText">
          {item.price === null ? '' : money(item.price)}
        </T>
        <T kind="small" color="primary">
          {item.note}
        </T>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  row: { flexDirection: 'row', gap: Spacing.three, borderRadius: Radius.md, padding: Spacing.two },
  photo: { width: 64, height: 64, borderRadius: Radius.sm },
  text: { flex: 1 },
});
