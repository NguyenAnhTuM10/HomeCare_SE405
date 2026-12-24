import { ServerEvent } from '@homecare/shared';
import { router, useFocusEffect } from 'expo-router';
import { Bell } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useAuth } from '@/auth/auth-context';
import { useRealtime, useRealtimeReconnect } from '@/lib/realtime';
import { IconButton } from '@/ui';
import { getUnreadCount } from './notifications-api';
import { badgeText } from './notification-state';

/**
 * HC-93 · Nút Chuông kèm số thông báo chưa đọc, mở màn Thông báo. Như nút chuông ở đầu trang của
 * prototype (`legacy/web/src/customer/App.jsx`). Số tải lại mỗi lần màn chứa nút hiện ra hoặc socket
 * nối lại, và tăng ngay khi có `notification.created`.
 */
export function NotificationBell({ soft = false }: { soft?: boolean }) {
  const { user } = useAuth();
  const technician = user?.role === 'TECHNICIAN';
  const [count, setCount] = useState(0);
  const version = useRef(0);
  const focused = useRef(false);

  const load = useCallback(async () => {
    const current = ++version.current;
    try {
      const result = await getUnreadCount();
      if (current === version.current) setCount(result.count);
    } catch {
      // Giữ số cũ: chuông chỉ là lối tắt, màn Thông báo tự báo lỗi khi mở.
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void load();
      return () => {
        focused.current = false;
      };
    }, [load]),
  );

  useRealtime(ServerEvent.NOTIFICATION_CREATED, () => {
    // Bỏ kết quả của lần tải đang chạy, nó có thể chưa tính thông báo này.
    version.current += 1;
    setCount((current) => current + 1);
  });
  useRealtimeReconnect(() => {
    if (focused.current) void load();
  });

  const label = count > 0 ? `Xem thông báo, ${count} chưa đọc` : 'Xem thông báo';
  const open = () =>
    router.navigate(technician ? '/technician/notifications' : '/customer/notifications');

  // Màn theo bộ giao diện mới dùng nút icon tròn cùng kiểu với các nút bên cạnh.
  if (soft) return <IconButton icon={Bell} label="Xem thông báo" badge={count} onPress={open} />;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={open}
      className="h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white active:bg-slate-50"
    >
      <Bell size={22} color="#334155" />
      {count > 0 ? (
        <View className="absolute -right-1.5 -top-1.5 h-5 min-w-5 items-center justify-center rounded-full border-2 border-white bg-rose-500 px-1">
          <Text className="text-xs font-bold text-white">{badgeText(count)}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}
