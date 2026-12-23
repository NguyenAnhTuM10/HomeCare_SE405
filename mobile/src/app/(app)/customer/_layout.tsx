import { Tabs } from 'expo-router';
import { CalendarDays, ClipboardList, CreditCard, Home, UserRound } from 'lucide-react-native';
import { Platform } from 'react-native';

/** First tab the customer sees. */
export const unstable_settings = { anchor: 'home' };

const hiddenTabRoute = {
  tabBarItemStyle: { display: 'none' },
  tabBarButton: () => null,
} as const;

const fullScreenRoute = {
  ...hiddenTabRoute,
  tabBarStyle: { display: 'none' },
} as const;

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
      {/*
        Mở từ ô dịch vụ ở Tổng quan hoặc từ lịch hẹn: không có nút riêng nhưng vẫn giữ thanh tab.
        Không dùng `href: null` (xem ghi chú bên dưới), nếu không bấm ô dịch vụ sẽ đứng yên.
      */}
      <Tabs.Screen name="cleaning" options={hiddenTabRoute} />
      <Tabs.Screen name="repair" options={hiddenTabRoute} />
      <Tabs.Screen name="tracking" options={hiddenTabRoute} />
      {/*
        Màn mở bằng điều hướng, không có nút trên thanh tab và ẩn thanh tab khi đang mở. Không dùng
        `href: null`: từ expo-router 58 tab có `href: null` là tab ẩn, mở tới là bị chuyển về tab đầu.
      */}
      {/* HC-94: chat của một booking, mở từ màn chi tiết. */}
      <Tabs.Screen name="chat/[bookingId]" options={fullScreenRoute} />
      <Tabs.Screen name="support-chat" options={fullScreenRoute} />
      <Tabs.Screen name="new-dispute" options={fullScreenRoute} />
      <Tabs.Screen name="disputes" options={fullScreenRoute} />
      {/* HC-32: các màn chỉnh sửa mở từ Hồ sơ và dùng toàn bộ chiều cao. */}
      <Tabs.Screen name="personal-info" options={fullScreenRoute} />
      <Tabs.Screen name="address-book" options={fullScreenRoute} />
      {/* HC-58: đặt lịch bằng chat với trợ lý, mở từ màn Đặt lịch. */}
      <Tabs.Screen name="assistant" options={fullScreenRoute} />
      {/* HC-93: màn Thông báo (Chuông), mở từ nút chuông ở Tổng quan hoặc khi bấm push. */}
      <Tabs.Screen name="notifications" options={fullScreenRoute} />
      {/* Spec đồ cũ mục 11: mở màn người bán từ Tổng quan và giữ nguyên các tab chính. */}
      <Tabs.Screen name="resale" options={fullScreenRoute} />
    </Tabs>
  );
}
