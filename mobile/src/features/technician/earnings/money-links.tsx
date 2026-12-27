/**
 * Lối vào tiền của thợ, đặt ở Tổng quan và Hồ sơ. Hai chỗ tách nhau vì là hai nguồn: Thu nhập là tiền làm việc
 * (HomeCare chi trả hằng tuần), Ví là hoa hồng giới thiệu món trên Chợ (tự rút về ngân hàng).
 */
import { router, type Href } from 'expo-router';
import { ChevronRight, HandCoins, Wallet } from 'lucide-react-native';
import { Text, View } from 'react-native';
import { Press } from '@/ui';

const links = [
  {
    icon: HandCoins,
    title: 'Thu nhập và công nợ',
    line: 'Tiền từng đơn, khoản phải nộp lại, nạp tiền',
    href: '/technician/earnings',
  },
  {
    icon: Wallet,
    title: 'Ví',
    line: 'Hoa hồng giới thiệu món, rút về ngân hàng',
    href: '/technician/community/wallet',
  },
] satisfies { icon: typeof Wallet; title: string; line: string; href: Href }[];

export function MoneyLinks() {
  return (
    <View className="rounded-3xl border border-slate-200 bg-white px-5 py-2">
      {links.map(({ icon: Icon, title, line, href }, index) => (
        <Press key={title} accessibilityRole="button" onPress={() => router.push(href)}>
          <View
            className={`min-h-16 flex-row items-center gap-3 py-3 ${index ? 'border-t border-slate-100' : ''}`}
          >
            <Icon size={22} color="#0369a1" />
            <View className="flex-1">
              <Text className="font-bold text-slate-950">{title}</Text>
              <Text className="text-sm text-slate-600">{line}</Text>
            </View>
            <ChevronRight size={18} color="#64748b" />
          </View>
        </Press>
      ))}
    </View>
  );
}
