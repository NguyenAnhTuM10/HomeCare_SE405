import { Tabs } from 'expo-router';
import { CalendarDays, ClipboardList, CreditCard, Home, UserRound } from 'lucide-react-native';
import { Platform } from 'react-native';

/** First tab the customer sees. */
export const unstable_settings = { anchor: 'home' };

/** Prototype customer navigation (sidebar) becomes the phone's bottom tab bar. */
export default function CustomerLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: '#020617',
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
        name="home"
        options={{
          title: 'Tổng quan',
          tabBarIcon: ({ color }) => <Home size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="booking"
        options={{
          title: 'Đặt lịch',
          tabBarIcon: ({ color }) => <ClipboardList size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          title: 'Lịch của tôi',
          tabBarIcon: ({ color }) => <CalendarDays size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="payment"
        options={{
          title: 'Thanh toán',
          tabBarIcon: ({ color }) => <CreditCard size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Hồ sơ',
          tabBarIcon: ({ color }) => <UserRound size={22} color={color} />,
        }}
      />
      {/* Reachable from the service cards later; no tab button of their own. */}
      <Tabs.Screen name="cleaning" options={{ href: null }} />
      <Tabs.Screen name="repair" options={{ href: null }} />
      <Tabs.Screen name="devices" options={{ href: null }} />
      <Tabs.Screen name="tracking" options={{ tabBarButton: () => null }} />
      {/* HC-94: chat của một booking, mở từ màn chi tiết; toàn màn hình, không có thanh tab. */}
      <Tabs.Screen
        name="chat/[bookingId]"
        options={{ href: null, tabBarStyle: { display: 'none' } }}
      />
    </Tabs>
  );
}
