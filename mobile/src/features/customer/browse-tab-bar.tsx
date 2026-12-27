/**
 * Thanh dưới ở các màn con để xem. Màn con nằm chồng lên thanh tab thật nên phải vẽ lại một thanh giống hệt; bấm một tab là
 * đóng hết màn con rồi mở tab đó (`openTab`). Nút Quay lại vẫn về đúng màn vừa rời như cũ.
 */
import { usePathname, type Href } from 'expo-router';
import {
  CalendarDays,
  Home,
  Settings,
  Store,
  UsersRound,
  type LucideIcon,
} from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { openTab } from '@/lib/navigation';
import { Press } from '@/ui';
import { paletteOf } from '@/ui/theme';
import { browseTab, customerTabTitles, type CustomerTab } from './tabs';

// Hình người dành cho trang cá nhân ở Cộng đồng; Tài khoản là chỗ quản lý nên dùng bánh răng.
export const customerTabIcons: Record<CustomerTab, LucideIcon> = {
  home: Home,
  schedule: CalendarDays,
  community: UsersRound,
  market: Store,
  profile: Settings,
};

const tabs = Object.keys(customerTabTitles) as CustomerTab[];
// Thanh tab dùng màu của bộ giao diện đã chốt (Biển sâu).
const theme = paletteOf('bien-sau');

export function WithBrowseTabBar({ children }: { children: ReactNode }) {
  const active = browseTab(usePathname());
  const typing = useKeyboardOpen();
  const insets = useSafeAreaInsets();
  const visible = active !== null && !typing;
  return (
    <View style={styles.fill}>
      {/* Thanh dưới đã chừa mép dưới của máy, màn bên trên không chừa thêm lần nữa. */}
      <SafeAreaInsetsContext.Provider value={visible ? { ...insets, bottom: 0 } : insets}>
        <View style={styles.fill}>{children}</View>
      </SafeAreaInsetsContext.Provider>
      {visible ? (
        <View
          accessibilityRole="tablist"
          style={[styles.bar, { paddingBottom: insets.bottom + 6 }]}
        >
          {tabs.map((tab) => {
            const Icon = customerTabIcons[tab];
            const selected = tab === active;
            const color = selected ? theme.primary : theme.textSecondary;
            return (
              <Press
                key={tab}
                accessibilityRole="tab"
                accessibilityLabel={customerTabTitles[tab]}
                accessibilityState={{ selected }}
                onPress={() => openTab(`/customer/${tab}` as Href)}
                style={styles.tab}
              >
                <Icon size={24} color={color} fill={selected ? theme.marker : 'none'} />
                <Text style={[styles.label, { color }]} numberOfLines={1}>
                  {customerTabTitles[tab]}
                </Text>
              </Press>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/** Đang gõ thì ẩn thanh, không thì bàn phím Android đẩy nó lên giữa màn. */
function useKeyboardOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setOpen(true));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setOpen(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return open;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bar: {
    flexDirection: 'row',
    paddingTop: 6,
    backgroundColor: theme.card,
    borderTopColor: theme.border,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  tab: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', gap: 2 },
  label: { fontFamily: 'Nunito_800ExtraBold', fontSize: 12 },
});
