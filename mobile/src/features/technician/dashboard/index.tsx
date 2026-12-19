import { router } from 'expo-router';
import {
  BadgeCheck,
  BriefcaseBusiness,
  CalendarDays,
  Clock3,
  WalletCards,
} from 'lucide-react-native';
import { View, Text, Pressable } from 'react-native';
import { Overview } from '../overview';
import type { MyEarnings } from '@homecare/shared';
import { useDebt } from '../../debt/use-debt';
import { currency } from '../../customer/payment/payment-state';
import { DebtWarning } from '../earnings/DebtWarning';

const time = new Intl.DateTimeFormat('vi-VN', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Ho_Chi_Minh',
});

export default function TechnicianDashboardScreen() {
  const { data } = useDebt<MyEarnings>('/payments/earnings/me');
  return (
    <Overview title="Ca làm việc hôm nay">
      {(p) => (
        <>
          <View className="flex-row flex-wrap justify-between gap-y-3">
            {[
              {
                icon: BriefcaseBusiness,
                label: 'Công việc được phân công',
                value: p.assigned + ' việc',
              },
              {
                icon: CalendarDays,
                label: 'Lịch làm việc hôm nay',
                value: p.today.length + ' lịch',
              },
              {
                icon: WalletCards,
                label: 'Thu nhập hôm nay',
                value: data?.income ? currency.format(data.income.totals.day) : '—',
              },
              { icon: BadgeCheck, label: 'Hoàn thành', value: p.completedJobs + ' việc' },
            ].map(({ icon: Icon, label, value }) => (
              <View
                key={label}
                className="w-[48%] gap-2 rounded-3xl border border-slate-200 bg-white p-4"
              >
                <View className="h-10 w-10 items-center justify-center rounded-2xl bg-sky-100">
                  <Icon size={20} color="#0369a1" />
                </View>
                <Text className="flex-1 font-semibold text-slate-500">{label}</Text>
                <Text className="text-2xl font-bold text-slate-950">{value}</Text>
              </View>
            ))}
          </View>
          <View className="gap-4 rounded-3xl border border-slate-200 bg-white p-5">
            <View className="flex-row items-center gap-2">
              <Clock3 color="#0369a1" size={20} />
              <Text className="text-lg font-bold text-slate-950">Lịch hôm nay</Text>
            </View>
            {p.today.length === 0 && (
              <Text className="text-slate-500">Hôm nay chưa có lịch làm việc.</Text>
            )}
            {p.today.map((job) => (
              <View
                key={job.code}
                className="flex-row items-center gap-3 border-t border-slate-100 pt-3"
              >
                <Text className="rounded-xl bg-sky-50 p-2 font-bold text-sky-700">
                  {time.format(new Date(job.scheduledStart))}
                </Text>
                <View className="flex-1">
                  <Text className="font-bold text-slate-950">{job.serviceName}</Text>
                  <Text className="text-slate-500">{job.code}</Text>
                </View>
              </View>
            ))}
            <Pressable accessibilityRole="button" onPress={() => router.push('/technician/jobs')}>
              <Text className="font-bold text-sky-700">Xem tất cả công việc →</Text>
            </Pressable>
          </View>
          {data && <DebtWarning earnings={data} />}
          <Pressable accessibilityRole="button" onPress={() => router.push('/technician/earnings')}>
            <Text className="text-center font-semibold text-sky-700">
              Xem thu nhập, công nợ và nạp tiền
            </Text>
          </Pressable>
        </>
      )}
    </Overview>
  );
}
