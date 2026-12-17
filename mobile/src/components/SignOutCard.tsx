import { LogOut } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useAuth } from '@/auth/auth-context';

/** Prototype style: the dark "Đang đăng nhập" card from the technician sidebar. */
export function SignOutCard() {
  const { user, signOut } = useAuth();
  const [busy, setBusy] = useState(false);

  return (
    <View className="mt-6 rounded-2xl bg-slate-950 p-4">
      <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">
        Đang đăng nhập
      </Text>
      <Text className="mt-2 font-bold text-white">{user?.fullName ?? '—'}</Text>
      <Text className="mt-1 text-sm text-slate-300">
        {user?.technicianCode ?? user?.email ?? '—'}
      </Text>
      <Pressable
        disabled={busy}
        onPress={() => {
          setBusy(true);
          void signOut().finally(() => setBusy(false));
        }}
        className="mt-4 h-10 flex-row items-center justify-center gap-2 rounded-xl bg-white active:bg-slate-100"
      >
        {busy ? <ActivityIndicator color="#020617" /> : <LogOut size={16} color="#020617" />}
        <Text className="text-sm font-bold text-slate-950">Đăng xuất</Text>
      </Pressable>
    </View>
  );
}
