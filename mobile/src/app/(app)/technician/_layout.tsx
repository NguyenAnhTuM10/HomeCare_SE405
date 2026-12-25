import { ChecklistProvider } from '@/features/technician/checklist';
import { useProgressSync } from '@/features/technician/jobs/progress';
import { Tabs } from 'expo-router';
import { Platform } from 'react-native';
import {
  BriefcaseBusiness,
  ClipboardCheck,
  ClipboardList,
  Navigation,
  UserRound,
} from 'lucide-react-native';

/** First tab the technician sees. */
export const unstable_settings = { anchor: 'jobs' };

/** Prototype technician navigation (sidebar) becomes the phone's bottom tab bar. */
export default function TechnicianLayout() {
  useProgressSync();
  return (
    <ChecklistProvider>
      <TechnicianTabs />
    </ChecklistProvider>
  );
}
function TechnicianTabs() {
  return (
    <Tabs
      // Quay lại từ màn mở qua tab khác thì về đúng tab vừa rời.
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: '#0284c7',
        tabBarInactiveTintColor: '#64748b',
        tabBarStyle: {
          backgroundColor: '#ffffff',
          borderTopColor: '#e2e8f0',
          ...(Platform.OS === 'web' ? { height: 64, paddingTop: 6, paddingBottom: 6 } : {}),
        },
        tabBarLabelStyle: { fontSize: Platform.OS === 'web' ? 10 : 11, fontWeight: '600' },
      }}
    >
      <Tabs.Screen
        name="dashboard"
        options={{
          title: 'Tổng quan',
          tabBarIcon: ({ color }) => <BriefcaseBusiness size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="jobs"
        options={{
          title: 'Công việc',
          tabBarIcon: ({ color }) => <ClipboardList size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="location"
        options={{
          title: 'Vị trí',
          tabBarIcon: ({ color }) => <Navigation size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="reports"
        options={{
          title: 'Báo cáo',
          tabBarIcon: ({ color }) => <ClipboardCheck size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Hồ sơ',
          tabBarIcon: ({ color }) => <UserRound size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="earnings"
        options={{
          tabBarItemStyle: { display: 'none' },
          tabBarButton: () => null,
          title: 'Thu nhập',
        }}
      />
      {/*
        HC-94: chat của một booking, mở từ màn chi tiết; toàn màn hình, không có thanh tab. Không dùng
        `href: null`: từ expo-router 58 tab có `href: null` là tab ẩn, mở tới là bị chuyển về tab đầu.
      */}
      <Tabs.Screen
        name="chat/[bookingId]"
        options={{
          tabBarItemStyle: { display: 'none' },
          tabBarButton: () => null,
          tabBarStyle: { display: 'none' },
        }}
      />
      {/* Cộng đồng: KTV mở từ Hồ sơ vì thanh tab đã đủ năm mục; dùng chung màn với khách. */}
      <Tabs.Screen
        name="community"
        options={{
          tabBarItemStyle: { display: 'none' },
          tabBarButton: () => null,
          tabBarStyle: { display: 'none' },
        }}
      />
      {/* HC-93: màn Thông báo (Chuông), mở từ nút chuông ở Công việc hoặc khi bấm push. */}
      <Tabs.Screen
        name="notifications"
        options={{
          tabBarItemStyle: { display: 'none' },
          tabBarButton: () => null,
          tabBarStyle: { display: 'none' },
        }}
      />
    </Tabs>
  );
}
