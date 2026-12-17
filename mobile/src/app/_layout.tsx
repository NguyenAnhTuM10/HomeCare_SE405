import '../../global.css';

import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider, useAuth } from '@/auth/auth-context';
import { SplashScreen } from '@/components/SplashScreen';
import { useRealtimeConnection } from '@/lib/realtime';

export default function RootLayout() {
  return (
    <AuthProvider>
      <RootNavigator />
      <StatusBar style="dark" />
    </AuthProvider>
  );
}

/**
 * Two protected groups: signed-in users reach the role tabs, everyone else only the login screens.
 * When the session changes the group is added/removed and Expo Router moves to its first screen.
 */
function RootNavigator() {
  const { status } = useAuth();
  useRealtimeConnection(status === 'authenticated');

  if (status === 'loading') return <SplashScreen />;

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      {/* HC-89: deep link `homecare://reset-password?token=...` mở màn đặt lại, kể cả khi chưa đăng nhập. */}
      <Stack.Screen name="reset-password" />
      <Stack.Protected guard={status === 'authenticated'}>
        <Stack.Screen name="(app)" />
      </Stack.Protected>
      <Stack.Protected guard={status === 'anonymous'}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
    </Stack>
  );
}
