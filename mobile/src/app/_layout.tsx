import '../../global.css';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { setTrackingSession, syncTracking } from '@/lib/location';

import { QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider, useAuth } from '@/auth/auth-context';
import { SplashScreen } from '@/components/SplashScreen';
import { usePostQueueRunner } from '@/features/community/post-queue-app';
import { PostQueueLine, PostQueueToast } from '@/features/community/post-queue-notice';
import { usePushNotifications } from '@/features/notifications/use-push-notifications';
import { useE2eeRegistration } from '@/features/social/use-e2ee';
import { queryClient } from '@/lib/query';
import { useRealtimeConnection } from '@/lib/realtime';
import { useAppFonts } from '@/ui/fonts';

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RootNavigator />
        <StatusBar style="dark" />
      </AuthProvider>
    </QueryClientProvider>
  );
}

/**
 * Two protected groups: signed-in users reach the role tabs, everyone else only the login screens.
 * When the session changes the group is added/removed and Expo Router moves to its first screen.
 */
function RootNavigator() {
  const { status, user } = useAuth();
  const fontsReady = useAppFonts();
  useRealtimeConnection(status === 'authenticated');
  usePushNotifications(status === 'authenticated' ? user : null);
  const userId = status === 'authenticated' ? (user?.id ?? null) : null;
  usePostQueueRunner(userId);
  useE2eeRegistration(userId);
  useEffect(() => {
    if (status === 'loading') return;
    void setTrackingSession(user?.role === 'TECHNICIAN');
    if (user?.role !== 'TECHNICIAN') return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void syncTracking();
    });
    return () => subscription.remove();
  }, [status, user?.role, user?.id]);

  // Chưa nạp xong font thì giữ màn chờ để chữ không nháy.
  if (status === 'loading' || !fontsReady) return <SplashScreen />;

  return (
    <>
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
      <PostQueueLine />
      <PostQueueToast />
    </>
  );
}
