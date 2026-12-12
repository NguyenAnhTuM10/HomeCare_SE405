import type { MyEarnings } from '@homecare/shared';
import { Text, View } from 'react-native';
import { warningLevel } from '../../debt/debt-state';
import { currency } from '../../customer/payment/payment-state';

export function DebtWarning({ earnings }: { earnings: MyEarnings }) {
  const { totals, debtLimit, dispatchSuspended } = earnings;
  const level = warningLevel(totals.available, debtLimit, dispatchSuspended);
  if (level === 'clear') return null;
  return (
    <View
      className={
        level === 'suspended'
          ? 'gap-1 rounded-2xl bg-rose-50 p-4'
          : 'gap-1 rounded-2xl bg-amber-50 p-4'
      }
    >
      <Text accessibilityRole="alert" className="font-bold text-slate-950">
        {level === 'suspended'
          ? 'Đã tạm ngưng nhận việc'
          : level === 'near'
            ? 'Sắp chạm hạn mức nợ'
            : 'Còn nợ hoa hồng'}
      </Text>
      <Text className="leading-5 text-slate-700">
        Hạn mức nợ {currency.format(Math.abs(debtLimit))}.{' '}
        {level === 'suspended'
          ? 'Nạp đủ để đưa số dư về 0 và nhận việc trở lại.'
          : 'Khi nợ vượt hạn mức, bạn sẽ tạm ngưng nhận việc mới.'}
      </Text>
    </View>
  );
}
