/**
 * Ví: tiền bán đồ, hoa hồng giới thiệu và tiền hoàn, chỉ xem (chưa rút được, spec market mục 6.10).
 * Có khoản mới so với lần xem trước thì pháo giấy và tiếng `cash`.
 */
import type { OrderWallet } from '@homecare/shared';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import {
  Card,
  Confetti,
  EmptyState,
  ErrorState,
  LoadingState,
  Mascot,
  Screen,
  ScreenHeader,
  sound,
  Spacing,
  T,
  useGoBack,
} from '@/ui';
import { useCommunityBase } from '@/features/community/base';
import { relativeTime } from '@/features/community/community-ui';
import { getWallet } from './social-api';
import { money, walletTotal } from './social-logic';
import { useIsCreator } from './use-creator';
import { useLoad } from '@/lib/query';

const KEY = 'homecare.wallet_seen';
const read = async () =>
  Platform.OS === 'web'
    ? (globalThis.localStorage?.getItem(KEY) ?? null)
    : SecureStore.getItemAsync(KEY);
const write = async (value: string) => {
  if (Platform.OS === 'web') globalThis.localStorage?.setItem(KEY, value);
  else await SecureStore.setItemAsync(KEY, value);
};

export function WalletScreen() {
  const back = useGoBack(
    useCommunityBase() === '/customer/community' ? '/customer/profile' : '/technician/community',
  );
  const wallet = useLoad('wallet', getWallet);
  return (
    <Screen header={<ScreenHeader title="Ví" onBack={back} />}>
      {wallet.data ? (
        <Loaded wallet={wallet.data} />
      ) : wallet.error ? (
        <ErrorState error={wallet.error} onRetry={wallet.reload} />
      ) : (
        <LoadingState label="Đang tải ví" />
      )}
    </Screen>
  );
}

const entryLabels: Record<OrderWallet['entries'][number]['kind'], string> = {
  COMMISSION: 'Hoa hồng',
  SALE: 'Bán hàng',
  RETURN_COST: 'Phí trả hàng',
  REFUND: 'Tiền hoàn',
};

function Loaded({ wallet }: { wallet: OrderWallet }) {
  const total = walletTotal(wallet);
  const creator = useIsCreator();
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    void read()
      .then((seen) => {
        if (seen !== null && total > Number(seen)) {
          setFresh(true);
          sound('cash');
        }
        return write(String(total));
      })
      .catch(() => undefined);
  }, [total]);

  return (
    <>
      {fresh && <Confetti />}
      <View style={styles.head}>
        <Mascot mood={fresh ? 'cheer' : 'happy'} size={72} />
        <CountMoney value={total} />
        <T color="textSecondary">{fresh ? 'Có khoản mới vào ví' : 'Tổng tiền trong ví'}</T>
      </View>
      {wallet.refunds.available > 0 && <Part title="Tiền hoàn" part={wallet.refunds} />}
      <Part title="Tiền bán đồ" part={wallet.sales} />
      {creator || wallet.commission.available + wallet.commission.pending > 0 ? (
        <Part title="Hoa hồng giới thiệu" part={wallet.commission} />
      ) : null}
      <T kind="small" color="textSecondary">
        Tiền nằm trong app, hiện chưa rút về ngân hàng được. Khoản đang chờ vào số dùng được khi đơn
        hoàn tất.
      </T>
      <T kind="heading">Lịch sử</T>
      {wallet.entries.length === 0 && (
        <EmptyState title="Chưa có khoản nào" line="Bán món đồ đầu tiên của bạn nhé." />
      )}
      {wallet.entries.map((entry, index) => (
        <Card key={index}>
          <View style={styles.row}>
            <View style={styles.flex}>
              <T kind="bodyBold" numberOfLines={2}>
                {entry.title}
              </T>
              <T kind="small" color="textSecondary">
                {entryLabels[entry.kind]}
                {' · '}
                {entry.status === 'PENDING'
                  ? 'Đang chờ'
                  : entry.status === 'CANCELLED'
                    ? 'Đã hủy'
                    : 'Đã vào ví'}
                {' · '}
                {relativeTime(entry.createdAt)}
              </T>
            </View>
            <T kind="heading" color={entry.amount < 0 ? 'warning' : 'success'}>
              {entry.amount > 0 ? '+' : ''}
              {money(entry.amount)}
            </T>
          </View>
        </Card>
      ))}
    </>
  );
}

function Part({ title, part }: { title: string; part: OrderWallet['sales'] }) {
  return (
    <Card>
      <T kind="bodyBold">{title}</T>
      <T kind="title" color={part.available < 0 ? 'warning' : 'text'}>
        {money(part.available)}
      </T>
      {part.pending > 0 && (
        <T kind="small" color="textSecondary">
          Đang chờ {money(part.pending)}
        </T>
      )}
    </Card>
  );
}

/** Số chạy tăng một lần; máy bật Giảm chuyển động thì hiện luôn. */
function CountMoney({ value }: { value: number }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (reduced) return;
    const start = Date.now();
    const timer = setInterval(() => {
      const progress = Math.min(1, (Date.now() - start) / 800);
      setShown(Math.round(value * progress));
      if (progress === 1) clearInterval(timer);
    }, 30);
    return () => clearInterval(timer);
  }, [reduced, value]);
  return <T kind="title">{money(reduced ? value : shown)}</T>;
}

const styles = StyleSheet.create({
  head: { alignItems: 'center', gap: Spacing.one },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  flex: { flex: 1 },
});
