import { Tabs, useSegments } from 'expo-router';
import { CalendarDays, Home, Store, UserRound, UsersRound } from 'lucide-react-native';
import { Platform } from 'react-native';
import { paletteOf } from '@/ui/theme';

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

// Thanh tab dùng màu của bộ giao diện đã chốt (Biển sâu); màn cũ bên trong giữ nguyên.
const theme = paletteOf('bien-sau');

const tabBarStyle = {
  backgroundColor: theme.card,
  borderTopColor: theme.border,
  ...(Platform.OS === 'web' ? { height: 68, paddingTop: 6, paddingBottom: 8 } : {}),
};

/** Prototype customer navigation (sidebar) becomes the phone's bottom tab bar. */
export default function CustomerLayout() {
  // Chợ và Cộng đồng có màn con: chỉ trang đầu hiện thanh tab, màn con dùng hết chiều cao.
  // Đường dẫn trang đầu là (app)/customer/<tab>, màn con có thêm đoạn thứ tư.
  const segments: string[] = useSegments();
  const stackTabBar =
    segments.length > 3 && segments[3] !== 'index' ? { display: 'none' as const } : tabBarStyle;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.primary,
        tabBarInactiveTintColor: theme.textSecondary,
        tabBarStyle,
        tabBarLabelStyle: { fontFamily: 'Nunito_800ExtraBold', fontSize: 12 },
      }}
    >
      <Tabs.Screen
        name="home"
        options={{
          title: 'Trang chủ',
          tabBarIcon: ({ color, focused }) => (
            <Home size={24} color={color} fill={focused ? theme.marker : 'none'} />
          ),
        }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          title: 'Lịch',
          tabBarIcon: ({ color, focused }) => (
            <CalendarDays size={24} color={color} fill={focused ? theme.marker : 'none'} />
          ),
        }}
      />
      {/* Lead chốt 24/12: Cộng đồng và Chợ có tab riêng; Đặt lịch, Thanh toán mở từ Tổng quan, Lịch, Hồ sơ. */}
      <Tabs.Screen
        name="community"
        options={{
          title: 'Cộng đồng',
          tabBarIcon: ({ color, focused }) => (
            <UsersRound size={24} color={color} fill={focused ? theme.marker : 'none'} />
          ),
          tabBarStyle: stackTabBar,
        }}
      />
      <Tabs.Screen
        name="market"
        options={{
          title: 'Chợ',
          tabBarIcon: ({ color, focused }) => (
            <Store size={24} color={color} fill={focused ? theme.marker : 'none'} />
          ),
          tabBarStyle: stackTabBar,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Tôi',
          tabBarIcon: ({ color, focused }) => (
            <UserRound size={24} color={color} fill={focused ? theme.marker : 'none'} />
          ),
        }}
      />
      {/*
        Mở từ ô dịch vụ ở Tổng quan hoặc từ lịch hẹn: không có nút riêng nhưng vẫn giữ thanh tab.
        Không dùng `href: null` (xem ghi chú bên dưới), nếu không bấm ô dịch vụ sẽ đứng yên.
      */}
      {/* Đồ cũ nay nằm trong tab Chợ; giữ đường dẫn cũ để thông báo và liên kết không hỏng. */}
      <Tabs.Screen name="resale" options={{ ...hiddenTabRoute, tabBarStyle: stackTabBar }} />
      <Tabs.Screen name="booking" options={hiddenTabRoute} />
      <Tabs.Screen name="payment" options={hiddenTabRoute} />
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
    </Tabs>
  );
}
