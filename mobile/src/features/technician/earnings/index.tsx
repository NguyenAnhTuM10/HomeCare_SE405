import {
  MOBILE_TOP_UP_RETURN_URL,
  type CreateTopUpResponse,
  type MyEarnings,
} from '@homecare/shared';
import { router } from 'expo-router';
import { ArrowLeft, RefreshCw } from 'lucide-react-native';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PaymentResult } from '@/components/PaymentResult';
import { api } from '@/lib/api-client';
import { currency, formatPaymentTime } from '../../customer/payment/payment-state';
import { DebtButton, DebtError } from '../../debt/DebtControls';
import { useDebt } from '../../debt/use-debt';
import { Income } from './Income';
import { DebtWarning } from './DebtWarning';
import { Uncollected } from './Uncollected';

const labels = {
  EARNING: 'Thu nhập dịch vụ',
  CASH_SETTLEMENT: 'Nộp lại từ đơn tiền mặt',
  PAYOUT: 'Chi trả',
  CANCELLATION_FEE: 'Phí hủy lịch',
  REFUND_RECOVERY: 'Thu hồi hoàn tiền',
  TOP_UP: 'Nạp tiền',
};
const statuses = { PENDING: 'Đang chờ', HELD: 'Tạm giữ', AVAILABLE: 'Khả dụng' };

export default function EarningsScreen() {
  const { data, error, busy, run, refresh, paidAmount, dismissPaid } =
    useDebt<MyEarnings>('/payments/earnings/me');
  // Cùng một bút toán hiện ở danh sách đơn và lịch sử: ghi mã đơn để thợ dò được hai bên.
  const codes = new Map(data?.income?.jobs.map((job) => [job.id, job.code]));
  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={['top', 'left', 'right']}>
      {paidAmount !== null && (
        <PaymentResult
          receipt={{
            ok: true,
            amount: currency.format(paidAmount),
            next: 'Tiền đã vào số dư. Bạn nhận việc bình thường.',
          }}
          primary={{ label: 'Xong', onPress: dismissPaid }}
          onClose={dismissPaid}
        />
      )}
      <ScrollView contentContainerClassName="mx-auto w-full max-w-2xl gap-4 px-4 py-4">
        <View className="flex-row items-center gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Về tổng quan"
            onPress={() => router.navigate('/technician/dashboard')}
            className="h-11 w-11 items-center justify-center"
          >
            <ArrowLeft size={22} color="#0f172a" />
          </Pressable>
          <Text accessibilityRole="header" className="flex-1 text-2xl font-bold text-slate-950">
            Thu nhập
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cập nhật số dư"
            onPress={() => void refresh()}
            className="h-11 w-11 items-center justify-center"
          >
            <RefreshCw size={20} color="#0369a1" />
          </Pressable>
        </View>
        <DebtError error={error} refresh={refresh} />
        {!data && !error && <ActivityIndicator />}
        {data?.income && <Income income={data.income} />}
        {data && (
          <View className="gap-4 rounded-3xl border border-slate-200 bg-white p-5">
            <View className="gap-1">
              <Text className="font-semibold text-slate-600">
                {data.totals.available < 0
                  ? 'Bạn đang nợ HomeCare'
                  : data.totals.available > 0
                    ? 'HomeCare sẽ trả bạn'
                    : 'Số dư'}
              </Text>
              <Text className="text-3xl font-bold text-slate-950">
                {currency.format(Math.abs(data.totals.available))}
              </Text>
              <Text className="text-sm leading-5 text-slate-500">
                {data.totals.available < 0
                  ? 'Là hoa hồng và phí dịch vụ trong số tiền mặt bạn đã cầm của khách.'
                  : 'HomeCare chuyển khoản cho bạn vào đợt chi trả hằng tuần.'}
              </Text>
            </View>
            <View className="flex-row gap-3">
              {(['pending', 'held'] as const).map((key) => (
                <View key={key} className="flex-1 gap-1 rounded-2xl bg-slate-50 p-3">
                  <Text className="text-slate-600">
                    {key === 'pending' ? 'Đang chờ' : 'Tạm giữ'}
                  </Text>
                  <Text className="font-bold text-slate-950">
                    {currency.format(data.totals[key])}
                  </Text>
                </View>
              ))}
            </View>
            <DebtWarning earnings={data} />
            {data.totals.available < 0 && (
              <DebtButton
                disabled={busy}
                label={
                  busy ? 'Đang xử lý…' : 'Nạp tiền · ' + currency.format(-data.totals.available)
                }
                onPress={() =>
                  void run(
                    'top-up',
                    (key) =>
                      api<CreateTopUpResponse>('/payments/top-ups', {
                        method: 'POST',
                        idempotencyKey: key,
                        body: { returnTo: 'MOBILE' },
                      }),
                    MOBILE_TOP_UP_RETURN_URL,
                  )
                }
              />
            )}
          </View>
        )}
        <Uncollected />
        {data && (
          <View className="gap-4 rounded-3xl border border-slate-200 bg-white p-5">
            <Text accessibilityRole="header" className="text-lg font-bold text-slate-950">
              Lịch sử giao dịch
            </Text>
            {!data.entries.length && <Text className="text-slate-500">Chưa có giao dịch.</Text>}
            {data.entries.map((entry) => (
              <View key={entry.id} className="gap-1 border-t border-slate-100 pt-3">
                <View className="flex-row flex-wrap justify-between gap-2">
                  <Text className="font-semibold text-slate-900">{labels[entry.kind]}</Text>
                  <Text
                    className={
                      entry.amount < 0 ? 'font-bold text-rose-700' : 'font-bold text-emerald-700'
                    }
                  >
                    {currency.format(entry.amount)}
                  </Text>
                </View>
                <Text className="text-sm text-slate-500">
                  {[codes.get(entry.id), formatPaymentTime(entry.createdAt), statuses[entry.status]]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
