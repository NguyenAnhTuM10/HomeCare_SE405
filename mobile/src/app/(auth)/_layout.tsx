import { Stack } from 'expo-router';

/** Always open the login screen first, never a placeholder tab. */
export const unstable_settings = { anchor: 'login' };

export default function AuthLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#f8fafc' } }} />
  );
}
