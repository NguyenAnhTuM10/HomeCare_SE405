import { router } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import { Pressable, Text } from 'react-native';

/** The auth stack hides headers, so the placeholder screens need their own way back. */
export function BackToLogin() {
  return (
    <Pressable
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/login'))}
      className="mt-6 flex-row items-center gap-2"
    >
      <ArrowLeft size={18} color="#64748b" />
      <Text className="text-sm font-bold text-slate-500">Quay lại đăng nhập</Text>
    </Pressable>
  );
}
