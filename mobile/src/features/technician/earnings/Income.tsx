import type { MyEarnings } from '@homecare/shared';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { currency, formatPaymentTime } from '../../customer/payment/payment-state';

const labels = { day: 'Hôm nay', week: 'Tuần này', month: 'Tháng này' };

export function Income({ income }: { income: MyEarnings['income'] }) {
  const [period, setPeriod] = useState<keyof typeof labels>('day');
  const jobs = income.jobs.filter((job) => job.periods.includes(period));
  return (
    <View className="gap-4 rounded-3xl border border-slate-200 bg-white p-4">
      <View className="flex-row rounded-2xl bg-slate-100 p-1">
        {(['day', 'week', 'month'] as const).map((key) => (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityState={{ selected: period === key }}
            onPress={() => setPeriod(key)}
            className={
              period === key
                ? 'min-h-11 flex-1 items-center justify-center rounded-xl bg-sky-700'
                : 'min-h-11 flex-1 items-center justify-center'
            }
          >
            <Text
              className={
                period === key ? 'font-semibold text-white' : 'font-semibold text-slate-600'
              }
            >
              {labels[key]}
            </Text>
          </Pressable>
        ))}
      </View>
      <View className="gap-1">
        <Text className="font-semibold text-slate-600">Thu nhập sau hoa hồng</Text>
        <Text className="text-3xl font-bold text-emerald-700">
          {currency.format(income.totals[period])}
        </Text>
        <Text className="text-sm text-slate-500">
          Gồm cả khoản chờ, tạm giữ, phí hủy và thu hồi trong kỳ.
        </Text>
      </View>
      {!jobs.length && <Text className="text-slate-500">Chưa có công việc trong kỳ.</Text>}
      {jobs.map((job) => (
        <View key={job.id} className="gap-2 border-t border-slate-100 pt-3">
          <Text className="font-bold text-slate-950">
            {job.code} · {job.cashDebt === null ? 'Trực tuyến' : 'Tiền mặt'}
          </Text>
          <Text className="text-sm text-slate-500">{formatPaymentTime(job.createdAt)}</Text>
          <Text className="text-slate-600">Giá dịch vụ {currency.format(job.price)}</Text>
          <Text className="text-slate-600">Hoa hồng {currency.format(job.commission)}</Text>
          <Text className="font-bold text-emerald-700">Thực nhận {currency.format(job.net)}</Text>
          {job.cashDebt !== null && (
            <Text className="font-semibold text-amber-800">
              Hoa hồng còn nợ {currency.format(job.cashDebt)}
            </Text>
          )}
        </View>
      ))}
    </View>
  );
}
