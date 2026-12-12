import type { ReportableUncollectedResponse } from '@homecare/shared';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { api } from '@/lib/api-client';
import { currency, formatPaymentTime } from '../../customer/payment/payment-state';
import { DebtButton, DebtError } from '../../debt/DebtControls';
import { useDebt } from '../../debt/use-debt';

export function Uncollected() {
  const { data, busy, error, run, refresh } = useDebt<ReportableUncollectedResponse>(
    '/payments/debts/reportable',
  );
  const [confirm, setConfirm] = useState<string>();
  if (!data?.bookings.length && !error) return null;
  return (
    <View className="gap-4 rounded-3xl border border-slate-200 bg-white p-5">
      <Text accessibilityRole="header" className="text-lg font-bold text-slate-950">
        Chưa thu tiền sau 24 giờ
      </Text>
      <DebtError error={error} refresh={refresh} />
      {data?.bookings.map(({ bookingId, code, total, workDoneAt }) => (
        <View key={bookingId} className="gap-2 border-t border-slate-100 pt-3">
          <Text className="font-bold text-slate-900">
            {code} · {currency.format(total)}
          </Text>
          <Text className="text-slate-600">Hoàn tất lúc {formatPaymentTime(workDoneAt)}</Text>
          {confirm === bookingId ? (
            <>
              <Text className="text-amber-900">
                Xác nhận khách còn nợ toàn bộ số tiền của lịch này?
              </Text>
              <DebtButton
                disabled={busy}
                label="Xác nhận chưa thu"
                onPress={() =>
                  void run(bookingId, async (key) => {
                    await api('/payments/debts/uncollected', {
                      method: 'POST',
                      body: { bookingId },
                      idempotencyKey: key,
                    });
                    setConfirm(undefined);
                  })
                }
              />
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                className="min-h-11 justify-center"
                onPress={() => setConfirm(undefined)}
              >
                <Text className="text-center font-semibold text-slate-700">Quay lại</Text>
              </Pressable>
            </>
          ) : (
            <DebtButton
              disabled={busy}
              label="Chưa thu được"
              onPress={() => setConfirm(bookingId)}
            />
          )}
        </View>
      ))}
    </View>
  );
}
