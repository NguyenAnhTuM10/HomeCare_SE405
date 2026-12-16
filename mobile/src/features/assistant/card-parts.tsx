import type { QuoteResponse } from '@homecare/shared';
import type { LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { formatBookingAmount } from '../customer/booking/booking-draft';

/** Khung và dòng dùng chung của các thẻ trợ lý (HC-58), cùng màu và bo góc với các màn khách. */

const badgeClasses = {
  amber: 'bg-amber-100 text-amber-800',
  emerald: 'bg-emerald-100 text-emerald-800',
  slate: 'bg-slate-100 text-slate-700',
} as const;

export function CardFrame({
  title,
  icon: Icon,
  badge,
  badgeTone = 'amber',
  children,
}: {
  title: string;
  icon: LucideIcon;
  badge?: string;
  badgeTone?: keyof typeof badgeClasses;
  children: ReactNode;
}) {
  return (
    <View className="gap-3 rounded-3xl border border-slate-200 bg-white p-4">
      <View className="flex-row items-center gap-3">
        <View className="h-9 w-9 items-center justify-center rounded-xl bg-indigo-50">
          <Icon size={18} color="#4338ca" />
        </View>
        <Text accessibilityRole="header" className="flex-1 font-bold text-slate-950">
          {title}
        </Text>
        {!!badge && (
          <Text
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${badgeClasses[badgeTone]}`}
          >
            {badge}
          </Text>
        )}
      </View>
      {children}
    </View>
  );
}

export function CardLine({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <View className="flex-row justify-between gap-4">
      <Text className={`flex-1 text-sm ${strong ? 'font-bold text-slate-950' : 'text-slate-600'}`}>
        {label}
      </Text>
      <Text
        className={`flex-1 text-right text-sm ${strong ? 'font-bold text-slate-950' : 'font-semibold text-slate-800'}`}
      >
        {value}
      </Text>
    </View>
  );
}

/** Các dòng báo giá và tổng, dùng chung cho thẻ báo giá và thẻ lịch nháp. */
export function QuoteLines({ quote }: { quote: QuoteResponse }) {
  return (
    <View className="gap-2 border-t border-slate-100 pt-3">
      {quote.lines.map((line, index) => (
        <CardLine
          key={`${line.kind}-${index}`}
          label={line.label}
          value={formatBookingAmount(line.amount)}
        />
      ))}
      <CardLine label="Tổng dự kiến" value={formatBookingAmount(quote.total)} strong />
      {!!quote.note && <Text className="text-sm leading-5 text-slate-600">{quote.note}</Text>}
    </View>
  );
}
