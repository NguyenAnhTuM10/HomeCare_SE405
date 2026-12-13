import {
  mobileDebtPaymentReturnUrl,
  type CreatePaymentResponse,
  type CustomerDebtListResponse,
} from '@homecare/shared';
import { Text, View } from 'react-native';
import { api } from '@/lib/api-client';
import { DebtButton, DebtError } from '../../debt/DebtControls';
import { useDebt } from '../../debt/use-debt';
import { currency, formatPaymentTime } from './payment-state';

export function CustomerDebts() {
  const { data, error, busy, run, refresh } =
    useDebt<CustomerDebtListResponse>('/payments/debts/me');
  if (!data?.debts.length && !error) return null;
  return (
    <View className="gap-3 rounded-3xl border border-amber-200 bg-amber-50 p-4">
      <Text accessibilityRole="header" className="text-lg font-bold text-amber-950">
        Khoản cần thanh toán
      </Text>
      <DebtError error={error} refresh={refresh} />
      {data?.debts.map((debt) => (
        <View key={debt.id} className="gap-2 rounded-2xl bg-white p-4">
          <Text className="font-bold text-slate-900">
            {debt.kind === 'UNPAID_SERVICE'
              ? 'Dịch vụ chưa thanh toán'
              : 'Phí hủy muộn hoặc vắng mặt'}
          </Text>
          <Text className="text-sm text-slate-600">{formatPaymentTime(debt.createdAt)}</Text>
          <DebtButton
            disabled={busy}
            label={'Trả nợ ' + currency.format(debt.amount)}
            onPress={() =>
              void run(
                debt.id,
                (key) =>
                  api<CreatePaymentResponse>('/payments/debts/' + debt.id + '/checkout', {
                    method: 'POST',
                    idempotencyKey: key,
                    body: { returnTo: 'MOBILE' },
                  }),
                mobileDebtPaymentReturnUrl(debt.id),
              )
            }
          />
        </View>
      ))}
    </View>
  );
}
