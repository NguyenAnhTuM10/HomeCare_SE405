import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { ChevronRight, MessagesSquare, Star, UserRound } from 'lucide-react-native';
import { Overview } from '../overview';
import { HotlineCard } from '@/components/HotlineCard';
import { SignOutCard } from '@/components/SignOutCard';
import { PushPermissionNotice } from '@/features/notifications/preferences-card';
import { BiometricCard } from '@/features/auth/biometric-card';
import { ChangePasswordCard } from '@/features/auth/change-password';
import { DemoPlaceCard } from '@/features/demo/demo-place-card';
import { MoneyLinks } from '../earnings/money-links';

/** HC-90 · Hồ sơ kỹ thuật viên. */
export default function TechnicianProfileScreen() {
  return (
    <Overview
      title="Hồ sơ kỹ thuật viên"
      footer={
        <>
          <MoneyLinks />
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/technician/community')}
            className="min-h-12 flex-row items-center gap-3 rounded-3xl border border-slate-200 bg-white p-5 active:bg-slate-50"
          >
            <MessagesSquare size={22} color="#0369a1" />
            <View className="flex-1">
              <Text className="font-bold text-slate-950">Cộng đồng</Text>
              <Text className="text-sm text-slate-600">Chia sẻ mẹo, trả lời câu hỏi của khách</Text>
            </View>
            <ChevronRight size={18} color="#64748b" />
          </Pressable>
          <DemoPlaceCard />
          <PushPermissionNotice />
          <BiometricCard />
          <ChangePasswordCard />
          <HotlineCard />
          <SignOutCard />
        </>
      }
    >
      {(p) => (
        <>
          <View className="gap-4 rounded-3xl border border-slate-200 bg-white p-5">
            <View className="flex-row items-center gap-4">
              <View className="h-16 w-16 items-center justify-center rounded-3xl bg-sky-100">
                <UserRound size={28} color="#0369a1" />
              </View>
              <View className="flex-1">
                <Text className="text-xl font-bold text-slate-950">{p.fullName}</Text>
                <Text className="text-slate-500">Kỹ thuật viên</Text>
              </View>
            </View>
            {[
              ['Mã kỹ thuật viên', p.technicianCode],
              ['Số điện thoại', p.phone],
              ['Email', p.email],
              ['Khu vực', p.serviceAreas.join(', ')],
              ['Kinh nghiệm', p.experienceYears + ' năm'],
            ].map(([label, value]) => (
              <View key={label} className="flex-row gap-2 border-t border-slate-100 pt-3">
                <Text className="text-slate-500">{label}</Text>
                <Text className="flex-1 text-right font-semibold text-slate-950">
                  {value || '—'}
                </Text>
              </View>
            ))}
          </View>
          <View className="gap-2 rounded-3xl border border-slate-200 bg-white p-5">
            <View className="flex-row items-center gap-2">
              <Star color="#d97706" fill="#fbbf24" size={22} />
              <Text className="text-xl font-bold">{p.rating.toFixed(1)} / 5</Text>
            </View>
            <Text className="font-semibold text-slate-700">
              {p.completedJobs} công việc đã hoàn thành
            </Text>
          </View>
        </>
      )}
    </Overview>
  );
}
