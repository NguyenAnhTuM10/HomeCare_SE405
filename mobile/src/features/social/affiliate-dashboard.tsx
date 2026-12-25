/**
 * Trang quản lý tiếp thị liên kết, chỉ của chính mình (market.md mục 5): số liệu 30 ngày, hoa hồng, từng món đang giới
 * thiệu. Người chưa đủ theo dõi thấy tiến độ thay cho số liệu.
 */
import { AFFILIATE_DAYS, type AffiliateDashboard } from '@homecare/shared';
import { router } from 'expo-router';
import { MousePointerClick, Package, Plus, Wallet, X, type LucideIcon } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Icon,
  LoadingState,
  Radius,
  Row,
  Screen,
  ScreenHeader,
  Spacing,
  T,
  useGoBack,
  useTheme,
} from '@/ui';
import { communityHref, useCommunityBase } from '@/features/community/base';
import { ItemChip } from '@/features/community/item-chip';
import { CreatorProgress } from './creator-progress';
import { openItem } from './open-item';
import { getAffiliate, removeShowcase, socialError } from './social-api';
import { compactCount, keptRateLine, money } from './social-logic';
import { useLoad } from '@/lib/query';

export function AffiliateDashboardScreen() {
  const base = useCommunityBase();
  const back = useGoBack(base);
  const page = useLoad('affiliate', getAffiliate);
  const go = (path: string) => router.push(communityHref(base, path));
  const data = page.data;
  return (
    <Screen
      header={<ScreenHeader title="Tiếp thị liên kết" onBack={back} />}
      footer={
        data?.isCreator ? (
          <Button label="Tìm món để giới thiệu" icon={Plus} onPress={() => go('affiliate-items')} />
        ) : undefined
      }
    >
      {data ? (
        <Loaded data={data} go={go} />
      ) : page.error ? (
        <ErrorState error={page.error} onRetry={page.reload} />
      ) : (
        <LoadingState label="Đang tải số liệu" />
      )}
    </Screen>
  );
}

function Loaded({ data, go }: { data: AffiliateDashboard; go: (path: string) => void }) {
  const base = useCommunityBase();
  const [error, setError] = useState('');
  const earned = data.commission.available + data.commission.pending;

  async function remove(entryId: string) {
    setError('');
    try {
      await removeShowcase(entryId);
    } catch (cause) {
      setError(socialError(cause));
    }
  }

  return (
    <>
      {!data.isCreator ? (
        <CreatorProgress followerCount={data.followerCount} onCompose={() => go('new')} />
      ) : null}
      {data.isCreator || earned > 0 ? (
        <>
          <Card tone="primarySoft">
            <T kind="small" color="textSecondary">
              Hoa hồng đã nhận
            </T>
            <T kind="title">{money(data.commission.available)}</T>
            <T kind="small" color="textSecondary">
              Đang chờ {money(data.commission.pending)}, vào Ví khi người mua xác nhận nhận hàng.
            </T>
            <Button label="Mở Ví" variant="secondary" icon={Wallet} onPress={() => go('wallet')} />
          </Card>
          <Row>
            <Stat icon={MousePointerClick} value={data.clicks} label="lượt bấm" />
            <Stat icon={Package} value={data.orders} label="đơn mua" />
          </Row>
          <T kind="small" color="textSecondary">
            Lượt bấm và đơn tính trong {AFFILIATE_DAYS} ngày qua. Đơn hủy hoặc trả hàng không tính.
          </T>
          <T kind="heading">Món đang giới thiệu</T>
          {error ? <T color="warning">{error}</T> : null}
          {data.items.length === 0 ? (
            <EmptyState
              title="Chưa giới thiệu món nào"
              line="Chọn món bạn dùng thấy tốt, đưa vào Trưng bày hoặc gắn vào video."
            />
          ) : null}
        </>
      ) : null}
      {(data.isCreator || earned > 0) &&
        data.items.map((line) => (
          <Card key={line.item.ref.id}>
            <ItemChip
              item={line.item}
              onPress={
                base === '/customer/community' ? () => void openItem(line.item.ref) : undefined
              }
            />
            <Row style={styles.numbers}>
              <Number value={compactCount(line.clicks)} label="lượt bấm" />
              <Number value={compactCount(line.orders)} label="đơn" />
              <Number value={money(line.earned)} label="hoa hồng" strong />
            </Row>
            {line.kept ? <T kind="small">{keptRateLine(line)}</T> : null}
            {line.showcaseId ? (
              <Button
                label="Bỏ khỏi Trưng bày"
                variant="ghost"
                icon={X}
                onPress={() => void remove(line.showcaseId!)}
              />
            ) : null}
          </Card>
        ))}
    </>
  );
}

function Stat({ icon, value, label }: { icon: LucideIcon; value: number; label: string }) {
  const theme = useTheme();
  return (
    <Card style={styles.flex}>
      <Row>
        <View style={[styles.badge, { backgroundColor: theme.primarySoft }]}>
          <Icon icon={icon} color="primary" />
        </View>
        <View style={styles.flex}>
          <T kind="heading">{compactCount(value)}</T>
          <T kind="small" color="textSecondary">
            {label}
          </T>
        </View>
      </Row>
    </Card>
  );
}

function Number({ value, label, strong }: { value: string; label: string; strong?: boolean }) {
  return (
    <View style={styles.flex}>
      <T kind="bodyBold" color={strong ? 'success' : 'text'}>
        {value}
      </T>
      <T kind="small" color="textSecondary">
        {label}
      </T>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  numbers: { gap: Spacing.two },
  badge: {
    width: 44,
    height: 44,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
