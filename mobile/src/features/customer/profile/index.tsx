/**
 * Tab Hồ sơ của khách (HC-32), nhóm lối vào tài khoản, tiện ích và hỗ trợ.
 * Điều hướng khách mở màn chỉnh sửa và các chức năng HomeCare đang có.
 */
import { router, type Href } from 'expo-router';
import {
  Megaphone,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  CreditCard,
  Headset,
  MapPin,
  Package,
  Store,
  User,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react-native';
import { type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/auth/auth-context';
import { HotlineCard } from '@/components/HotlineCard';
import { SignOutCard } from '@/components/SignOutCard';
import { BiometricCard } from '@/features/auth/biometric-card';
import { ChangePasswordCard } from '@/features/auth/change-password';
import { BookingButton, BookingNotice } from '@/features/customer/booking/booking-controls';
import { NotificationPreferencesCard } from '@/features/notifications/preferences-card';
import { getMe } from '@/features/social/social-api';
import { profileInitial } from './profile-form';
import { useProfile } from './use-profile';
import { openTab } from '@/lib/navigation';

const rowsClass = 'rounded-3xl border border-slate-200 bg-white px-4';

export default function CustomerProfileScreen() {
  const { user } = useAuth();
  const { profile: current, error, reload } = useProfile(user?.id);

  const name = current?.name ?? user?.fullName ?? 'Khách hàng';

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-50">
      <ScrollView className="flex-1">
        <View className="mx-auto w-full max-w-2xl gap-5 p-4">
          <Text accessibilityRole="header" className="text-2xl font-bold text-slate-950">
            Hồ sơ người dùng
          </Text>
          <View className="flex-row items-center gap-4 rounded-3xl border border-slate-200 bg-white p-4">
            <View className="h-16 w-16 items-center justify-center rounded-full bg-cyan-600">
              <Text className="text-2xl font-bold text-white">{profileInitial(name)}</Text>
            </View>
            <View className="flex-1 gap-1">
              <Text className="text-lg font-bold text-slate-950">{name}</Text>
              <Text className="text-sm text-slate-600">
                {(current ? current.email : user?.email) ?? 'Chưa cập nhật email'}
              </Text>
              <Text className="text-sm text-slate-600">
                {current?.phone ?? 'Chưa cập nhật số điện thoại'}
              </Text>
            </View>
          </View>
          {!!error && (
            <View className="gap-2">
              <BookingNotice message={error} error />
              <BookingButton label="Thử lại" onPress={reload} />
            </View>
          )}
          <SocialLinks />
          <ProfileGroup title="Tài khoản">
            <View className={rowsClass}>
              <ProfileRow
                icon={User}
                title="Thông tin cá nhân"
                divider
                onPress={() => router.push('/customer/personal-info')}
              />
              <ProfileRow
                icon={MapPin}
                title="Địa chỉ sử dụng dịch vụ"
                divider
                detail={current?.address}
                onPress={() => router.push('/customer/address-book')}
              />
              <ProfileRow
                icon={CreditCard}
                title="Thanh toán"
                onPress={() => router.navigate('/customer/payment')}
              />
            </View>
          </ProfileGroup>
          <ProfileGroup title="Tiện ích">
            <View className={rowsClass}>
              <ProfileRow
                icon={Wrench}
                title="Vật dụng đã đăng ký"
                divider
                onPress={() => router.push('/devices')}
              />
              <ProfileRow
                icon={CalendarDays}
                title="Lịch sử dịch vụ"
                onPress={() => router.navigate('/customer/schedule')}
              />
            </View>
          </ProfileGroup>
          <ProfileGroup title="Cài đặt và hỗ trợ">
            <NotificationPreferencesCard />
            <BiometricCard />
            <ChangePasswordCard />
            <HotlineCard />
            <View className={rowsClass}>
              <ProfileRow
                icon={Headset}
                title="Chat hỗ trợ"
                divider
                onPress={() =>
                  router.push({ pathname: '/customer/support-chat', params: { bookingId: '' } })
                }
              />
              <ProfileRow
                icon={ClipboardList}
                title="Khiếu nại của tôi"
                onPress={() => router.push('/customer/disputes')}
              />
            </View>
          </ProfileGroup>
          <SignOutCard />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

/** Lối vào Trang cá nhân, Ví, Đơn mua và Tôi bán (route Đơn mua, Tôi bán thuộc phần Chợ). */
function SocialLinks() {
  async function openPage() {
    try {
      const { publicId } = await getMe();
      router.push({ pathname: '/customer/community/u/[publicId]', params: { publicId } });
    } catch {
      // Chưa tải được thì mở tab Cộng đồng, ở đó có nút Trang cá nhân.
      openTab('/customer/community');
    }
  }
  return (
    <ProfileGroup title="Cộng đồng và mua bán">
      <View className={rowsClass}>
        <ProfileRow icon={Users} title="Trang cá nhân" divider onPress={() => void openPage()} />
        <ProfileRow
          icon={Wallet}
          title="Ví"
          divider
          onPress={() => router.push('/customer/community/wallet' as Href)}
        />
        <ProfileRow
          icon={Megaphone}
          title="Tiếp thị liên kết"
          detail="Dành cho người làm nội dung"
          divider
          onPress={() => router.push('/customer/community/affiliate' as Href)}
        />
        <ProfileRow
          icon={Package}
          title="Đơn mua"
          divider
          onPress={() => router.push('/customer/market/orders' as Href)}
        />
        <ProfileRow
          icon={Store}
          title="Tôi bán"
          onPress={() => router.push('/customer/market/selling' as Href)}
        />
      </View>
    </ProfileGroup>
  );
}

function ProfileGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <Text accessibilityRole="header" className="px-1 text-base font-bold text-slate-950">
        {title}
      </Text>
      {children}
    </View>
  );
}

function ProfileRow({
  icon: Icon,
  title,
  detail,
  divider,
  onPress,
}: {
  icon: typeof User;
  title: string;
  detail?: string | null;
  divider?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      className={`flex-row items-center gap-3 py-3 ${divider ? 'border-b border-slate-100' : ''}`}
      onPress={onPress}
    >
      <View className="rounded-xl bg-cyan-50 p-2">
        <Icon size={20} color="#0e7490" />
      </View>
      <View className="flex-1">
        <Text className="font-semibold text-slate-950">{title}</Text>
        {!!detail && (
          <Text numberOfLines={1} className="mt-1 text-sm text-slate-600">
            {detail}
          </Text>
        )}
      </View>
      <ChevronRight size={18} color="#64748b" />
    </Pressable>
  );
}
