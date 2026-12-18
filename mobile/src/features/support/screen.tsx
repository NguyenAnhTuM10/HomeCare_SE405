/**
 * Khung giao diện HC-99 dùng chung cho /disputes và /support/tickets.
 * Tab ẩn cần trả khách về đúng màn đã mở nó.
 */
import { router, useFocusEffect } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { useCallback, useState, type ReactNode } from 'react';
import { BackHandler, Pressable, Text, View, KeyboardAvoidingView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export function leaveSupport(bookingId?: string) {
  if (bookingId) router.navigate({ pathname: '/customer/schedule', params: { bookingId } });
  else router.navigate('/customer/profile');
}

// Tab vẫn được giữ khi rời màn. Tháo nội dung để rời phòng và bỏ dữ liệu lịch cũ.
export function Focused({ children }: { children: ReactNode }) {
  const [active, setActive] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setActive(true);
      return () => setActive(false);
    }, []),
  );
  return active ? children : null;
}

export function SupportScreen({
  title,
  back,
  children,
}: {
  title: string;
  back: () => void;
  children: ReactNode;
}) {
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        back();
        return true;
      });
      return () => sub.remove();
    }, [back]),
  );
  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      <View className="flex-row items-center gap-2 border-b border-slate-200 bg-white px-3 py-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          className="h-11 w-11 items-center justify-center"
          onPress={back}
        >
          <ArrowLeft size={22} color="#020617" />
        </Pressable>
        <Text className="flex-1 text-lg font-bold text-slate-950">{title}</Text>
      </View>
      <KeyboardAvoidingView behavior="padding" className="flex-1">
        {children}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
