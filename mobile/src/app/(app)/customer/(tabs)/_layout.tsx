import { Tabs } from 'expo-router';
import { Platform } from 'react-native';
import { customerTabIcons } from '@/features/customer/browse-tab-bar';
import { customerTabTitles, type CustomerTab } from '@/features/customer/tabs';
import { paletteOf } from '@/ui/theme';

/** First tab the customer sees. */
export const unstable_settings = { anchor: 'home' };

const hiddenTabRoute = {
  tabBarItemStyle: { display: 'none' },
  tabBarButton: () => null,
} as const;

// Thanh tab dùng màu của bộ giao diện đã chốt (Biển sâu); màn cũ bên trong giữ nguyên.
const theme = paletteOf('bien-sau');

const tabBarStyle = {
  backgroundColor: theme.card,
  borderTopColor: theme.border,
  ...(Platform.OS === 'web' ? { height: 68, paddingTop: 6, paddingBottom: 8 } : {}),
};

/** Prototype customer navigation (sidebar) becomes the phone's bottom tab bar. */
export default function CustomerTabs() {
  return (
    <Tabs
      // Rời Đặt lịch, Thanh toán… thì về tab vừa mở nó, không nhảy về Trang chủ.
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.primary,
        tabBarInactiveTintColor: theme.textSecondary,
        tabBarStyle,
        tabBarLabelStyle: { fontFamily: 'Nunito_800ExtraBold', fontSize: 12 },
      }}
    >
      {/* Lead chốt 24/12: Cộng đồng và Chợ có tab riêng; Đặt lịch, Thanh toán mở từ Tổng quan, Lịch, Hồ sơ. */}
      {(Object.keys(customerTabTitles) as CustomerTab[]).map((name) => {
        const Icon = customerTabIcons[name];
        return (
          <Tabs.Screen
            key={name}
            name={name}
            options={{
              title: customerTabTitles[name],
              tabBarIcon: ({ color, focused }) => (
                <Icon size={24} color={color} fill={focused ? theme.marker : 'none'} />
              ),
            }}
          />
        );
      })}
      {/*
        Mở từ ô dịch vụ ở Tổng quan hoặc từ lịch hẹn: không có nút riêng nhưng vẫn giữ thanh tab.
        Không dùng `href: null`: từ expo-router 58 tab như vậy mở tới là bị chuyển về tab đầu.
      */}
      <Tabs.Screen name="booking" options={hiddenTabRoute} />
      <Tabs.Screen name="payment" options={hiddenTabRoute} />
      <Tabs.Screen name="cleaning" options={hiddenTabRoute} />
      <Tabs.Screen name="repair" options={hiddenTabRoute} />
      <Tabs.Screen name="tracking" options={hiddenTabRoute} />
    </Tabs>
  );
}
