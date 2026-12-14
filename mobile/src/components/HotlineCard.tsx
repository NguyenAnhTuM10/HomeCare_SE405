import * as Linking from 'expo-linking';
import { Phone } from 'lucide-react-native';
import { Alert, Pressable, Text, View } from 'react-native';

/** HC-28 · Số tổng đài CSKH. Đặt `EXPO_PUBLIC_HOTLINE` để đổi số khi chạy app. */
const HOTLINE = process.env.EXPO_PUBLIC_HOTLINE?.trim() || '1900 1234';

/** Nút gọi hotline: mở trình quay số của máy với số tổng đài (`tel:`), người dùng tự bấm gọi. */
export function HotlineCard() {
  const call = () => {
    Linking.openURL(`tel:${HOTLINE.replace(/[^\d+]/g, '')}`).catch(() => {
      Alert.alert('Không mở được trình quay số', `Vui lòng gọi tổng đài ${HOTLINE}.`);
    });
  };

  return (
    <View className="mt-6 rounded-2xl border border-slate-200 bg-white p-4">
      <Text className="text-xs font-bold uppercase tracking-wide text-slate-500">
        Hỗ trợ khách hàng
      </Text>
      <Text className="mt-2 text-sm leading-6 text-slate-500">
        Cần hỗ trợ gấp? Gọi tổng đài HomeCare.
      </Text>
      <Pressable
        onPress={call}
        className="mt-4 h-10 flex-row items-center justify-center gap-2 rounded-xl bg-slate-950 active:bg-slate-800"
      >
        <Phone size={16} color="#ffffff" />
        <Text className="text-sm font-bold text-white">Gọi hotline {HOTLINE}</Text>
      </Pressable>
    </View>
  );
}
