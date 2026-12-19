import { HotlineCard } from '@/components/HotlineCard';
import { router } from 'expo-router';
import { Headset, ClipboardList, ChevronRight } from 'lucide-react-native';
import { Pressable, View, Text } from 'react-native';
import { ScreenPlaceholder } from '@/components/ScreenPlaceholder';
import { SignOutCard } from '@/components/SignOutCard';
import { NotificationPreferencesCard } from '@/features/notifications/preferences-card';
import { ChangePasswordCard } from '@/features/auth/change-password';

/** HC-32 · Hồ sơ khách hàng, địa chỉ, thiết bị. */
export default function CustomerProfileScreen() {
  return (
    <ScreenPlaceholder
      eyebrow="Profile domain"
      title="Hồ sơ người dùng"
      description="Quản lý thông tin cá nhân, địa chỉ, bảo mật và ưu tiên phục vụ."
      ticket="HC-32"
    >
      <NotificationPreferencesCard />
      <ChangePasswordCard />
      <HotlineCard />
      <View className="mt-4 rounded-2xl border border-slate-200 bg-white px-4">
        <Pressable
          accessibilityRole="button"
          className="flex-row items-center gap-3 border-b border-slate-100 py-4"
          onPress={() =>
            router.push({ pathname: '/customer/support-chat', params: { bookingId: '' } })
          }
        >
          <Headset size={21} color="#4338ca" />
          <Text className="flex-1 font-semibold text-slate-950">Chat hỗ trợ</Text>
          <ChevronRight size={18} color="#64748b" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          className="flex-row items-center gap-3 py-4"
          onPress={() => router.push('/customer/disputes')}
        >
          <ClipboardList size={21} color="#4338ca" />
          <Text className="flex-1 font-semibold text-slate-950">Khiếu nại của tôi</Text>
          <ChevronRight size={18} color="#64748b" />
        </Pressable>
      </View>
      <SignOutCard />
    </ScreenPlaceholder>
  );
}
