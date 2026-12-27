import type { MyEarnings } from '@homecare/shared';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { currency, formatPaymentTime } from '../../customer/payment/payment-state';
import { cashBreakdown } from './cash-breakdown';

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
          Gồm cả tiền mặt bạn đã cầm, khoản chờ, tạm giữ, phí hủy và thu hồi trong kỳ.
        </Text>
      </View>
      {!jobs.length && <Text className="text-slate-500">Chưa có công việc trong kỳ.</Text>}
      {jobs.map((job) => (
        <View key={job.id} className="gap-2 border-t border-slate-100 pt-3">
          <Text className="font-bold text-slate-950">
            {job.code} · {job.cashDebt === null ? 'Trực tuyến' : 'Tiền mặt'}
          </Text>
          <Text className="text-sm text-slate-500">{formatPaymentTime(job.createdAt)}</Text>
          {cashBreakdown(job) ? <CashJob job={job} /> : <AppJob job={job} />}
        </View>
      ))}
    </View>
  );
}

type Job = MyEarnings['income']['jobs'][number];

/** Khách trả qua app: HomeCare giữ tiền, thợ nhận phần sau hoa hồng. */
function AppJob({ job }: { job: Job }) {
  return (
    <>
      <Line label="Giá dịch vụ" value={currency.format(job.price)} />
      <Line label="Hoa hồng HomeCare" value={currency.format(-job.commission)} />
      <Line label="Bạn nhận" value={currency.format(job.net)} tone="good" />
    </>
  );
}

/** Khách trả tiền mặt: thợ cầm hết rồi nộp lại hoa hồng và phí dịch vụ. */
function CashJob({ job }: { job: Job }) {
  const { collected, payBack, feeAfterVoucher } = cashBreakdown(job)!;
  return (
    <>
      <Line label="Khách đưa bạn" value={currency.format(collected)} />
      <Line label="Bạn giữ" value={currency.format(job.net)} tone="good" />
      <Line
        label={payBack < 0 ? 'HomeCare trả thêm bạn' : 'Nộp lại HomeCare'}
        value={currency.format(Math.abs(payBack))}
        tone={payBack < 0 ? 'good' : 'owe'}
      />
      <Text className="text-sm leading-5 text-slate-500">
        Hoa hồng {currency.format(job.commission)}
        {feeAfterVoucher < 0
          ? ` trừ mã giảm giá HomeCare chịu ${currency.format(-feeAfterVoucher)}`
          : ` + phí dịch vụ ${currency.format(feeAfterVoucher)}`}
        {payBack > 0 &&
          (job.cashDebt ? ` · còn nợ ${currency.format(job.cashDebt)}` : ' · đã nộp đủ')}
      </Text>
    </>
  );
}

function Line({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'owe' }) {
  const color =
    tone === 'good' ? 'text-emerald-700' : tone === 'owe' ? 'text-amber-800' : 'text-slate-900';
  return (
    <View className="flex-row justify-between gap-3">
      <Text className="flex-1 text-slate-600">{label}</Text>
      <Text className={`font-bold ${color}`}>{value}</Text>
    </View>
  );
}
