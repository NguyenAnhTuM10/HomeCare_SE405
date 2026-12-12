import { router } from 'expo-router';
import { ChevronRight, WalletCards } from 'lucide-react-native';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MyEarnings } from '@homecare/shared';
import { useDebt } from '../../debt/use-debt';
import { currency } from '../../customer/payment/payment-state';
import { DebtWarning } from '../earnings/DebtWarning';

export default function TechnicianDashboardScreen() {
  const { data } = useDebt<MyEarnings>('/payments/earnings/me');
  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-slate-50">
      <ScrollView contentContainerClassName="mx-auto w-full max-w-2xl gap-5 px-5 py-6">
        <View>
          <Text className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Ca làm việc hôm nay
          </Text>
          <Text accessibilityRole="header" className="mt-1 text-2xl font-bold text-slate-950">
            Tổng quan công việc
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/technician/earnings')}
          className="gap-4 rounded-3xl border border-slate-200 bg-white p-5"
        >
          <View className="flex-row items-center gap-3">
            <View className="h-12 w-12 items-center justify-center rounded-2xl bg-sky-100">
              <WalletCards color="#0369a1" size={24} />
            </View>
            <View className="flex-1 gap-1">
              <Text className="text-sm font-semibold text-slate-600">Thu nhập khả dụng</Text>
              <Text className="text-xl font-bold text-slate-950">
                {data ? currency.format(data.totals.available) : 'Xem thu nhập'}
              </Text>
            </View>
            <ChevronRight color="#64748b" size={22} />
          </View>
          {data && <DebtWarning earnings={data} />}
          <Text className="font-semibold text-sky-700">
            {data && data.totals.available < 0
              ? 'Xem công nợ và nạp tiền'
              : 'Xem thu nhập và các lịch chưa thu tiền'}
          </Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}
