import { Stack } from 'expo-router';

import { useTheme } from '@/ui';

/** Always open the login screen first, never a placeholder tab. */
export const unstable_settings = { anchor: 'login' };

export default function AuthLayout() {
  const theme = useTheme();
  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.background } }}
    >
      {/* Hai tab của cùng một khung: đổi bằng mờ dần, không trượt cả màn sang ngang. */}
      <Stack.Screen name="login" options={{ animation: 'fade' }} />
      <Stack.Screen name="register" options={{ animation: 'fade' }} />
    </Stack>
  );
}
