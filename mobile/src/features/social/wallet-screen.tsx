/**
 * Ví: tiền bán đồ, hoa hồng giới thiệu và tiền hoàn; rút về ngân hàng được (docs/specs/wallet.md).
 * Có khoản mới so với lần xem trước thì pháo giấy và tiếng `cash`.
 */
import { banks, type OrderWallet, type WithdrawalView } from '@homecare/shared';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import {
  Button,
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
import { money, walletHead, walletTotal } from './social-logic';
import { useIsCreator } from './use-creator';
import { withdrawalStatusText, withdrawBlocked } from './withdraw-form';
import { WithdrawSheet } from './withdraw-sheet';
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
        <Loaded wallet={wallet.data} onChanged={wallet.reload} />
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
  RETURN_COST: 'Phí giao hai chiều của đơn trả',
  REFUND: 'Tiền hoàn',
  WITHDRAWAL: 'Rút tiền',
  WITHDRAWAL_RETURN: 'Trả lại ví',
};

function Loaded({ wallet, onChanged }: { wallet: OrderWallet; onChanged: () => void }) {
  const total = walletTotal(wallet);
  const creator = useIsCreator();
  const [fresh, setFresh] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const head = walletHead(wallet.available);
  const blocked = withdrawBlocked(wallet.available, wallet.withdrawals);
  const [latest] = wallet.withdrawals;
  useEffect(() => {
    void read()
      .then((seen) => {
        // Rút tiền làm tổng giảm: câu "có khoản mới" phải tắt đi.
        // Còn nợ thì khoản chờ mới chưa phải tiền của mình, nên không ăn mừng.
        const gained = seen !== null && total > Number(seen) && wallet.available >= 0;
        setFresh(gained);
        if (gained) sound('cash');
        return write(String(total));
      })
      .catch(() => undefined);
  }, [total, wallet.available]);

  return (
    <>
      {fresh && <Confetti />}
      <View style={styles.head}>
        <Mascot mood={head.hint ? 'think' : fresh ? 'cheer' : 'happy'} size={72} />
        <CountMoney value={head.amount} color={head.hint ? 'warning' : 'text'} />
        <T color="textSecondary">{fresh ? 'Có khoản mới vào ví' : head.label}</T>
        {head.hint ? (
          <T kind="small" color="textSecondary" style={styles.center}>
            {head.hint}
          </T>
        ) : null}
      </View>
      <Button
        label="Rút tiền về ngân hàng"
        disabled={!!blocked}
        onPress={() => setWithdrawing(true)}
      />
      {blocked ? (
        <T kind="small" color="textSecondary" style={styles.center}>
          {blocked}
        </T>
      ) : null}
      {latest ? <Withdrawal row={latest} /> : null}
      <WithdrawSheet
        open={withdrawing}
        available={wallet.available}
        onClose={() => setWithdrawing(false)}
        onDone={() => {
          setWithdrawing(false);
          onChanged();
        }}
      />
      {wallet.refunds.available > 0 && <Part title="Tiền hoàn" part={wallet.refunds} />}
      <Part title="Tiền bán đồ" part={wallet.sales} />
      {creator || wallet.commission.available + wallet.commission.pending > 0 ? (
        <Part title="Hoa hồng giới thiệu" part={wallet.commission} />
      ) : null}
      <T kind="small" color="textSecondary">
        Khoản đang chờ vào số dư khi đơn hoàn tất.
      </T>
      <T kind="heading">Lịch sử</T>
      {wallet.entries.length === 0 && (
        <EmptyState
          title="Chưa có khoản nào"
          line="Tiền bán đồ, hoa hồng và tiền hoàn sẽ hiện ở đây."
        />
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
                    : entry.amount < 0
                      ? 'Đã trừ khỏi ví'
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

/** Yêu cầu rút gần nhất: số tiền, tài khoản nhận và kết quả. */
function Withdrawal({ row }: { row: WithdrawalView }) {
  return (
    <Card>
      <T kind="bodyBold">
        Rút {money(row.amount)} về {banks[row.bankCode]} ••{row.accountLast4}
      </T>
      <T kind="small" color={row.status === 'REJECTED' ? 'warning' : 'textSecondary'}>
        {withdrawalStatusText[row.status]} · {relativeTime(row.decidedAt ?? row.createdAt)}
      </T>
      {row.note ? <T kind="small">Lý do: {row.note}</T> : null}
      {row.reference ? <T kind="small">Mã giao dịch: {row.reference}</T> : null}
    </Card>
  );
}

function Part({ title, part }: { title: string; part: OrderWallet['sales'] }) {
  return (
    <Card>
      <T kind="bodyBold">{title}</T>
      <T kind="title" color={part.available < 0 ? 'warning' : 'text'}>
        {money(part.available)}
      </T>
      {part.available < 0 && (
        <T kind="small" color="textSecondary">
          Đã trừ phí giao hai chiều của đơn bị trả
        </T>
      )}
      {part.pending > 0 && (
        <T kind="small" color="textSecondary">
          Đang chờ {money(part.pending)}
        </T>
      )}
    </Card>
  );
}

/** Số chạy tăng một lần; máy bật Giảm chuyển động thì hiện luôn. */
function CountMoney({ value, color }: { value: number; color: 'text' | 'warning' }) {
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
  return (
    <T kind="title" color={color}>
      {money(reduced ? value : shown)}
    </T>
  );
}

const styles = StyleSheet.create({
  head: { alignItems: 'center', gap: Spacing.one },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  flex: { flex: 1 },
  center: { textAlign: 'center' },
});
