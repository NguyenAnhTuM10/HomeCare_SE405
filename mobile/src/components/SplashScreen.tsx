import { ShieldCheck } from 'lucide-react-native';
import { Text, View } from 'react-native';

/** Shown while the session in SecureStore is exchanged for a fresh access token. */
export function SplashScreen() {
  return (
    <View className="flex-1 items-center justify-center bg-slate-950">
      <View className="h-16 w-16 items-center justify-center rounded-3xl bg-white">
        <ShieldCheck size={28} color="#020617" />
      </View>
      <Text className="mt-5 text-3xl font-bold text-white">HomeCare</Text>
      <Text className="mt-2 text-sm text-slate-300">Nền tảng chăm sóc nhà ở</Text>
    </View>
  );
}
