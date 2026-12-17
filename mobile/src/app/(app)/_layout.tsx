import { Redirect, Stack, usePathname } from 'expo-router';
import { useAuth } from '@/auth/auth-context';

/**
 * Single place where the app enforces "customers see customer tabs, technicians see technician
 * tabs". UX only — the API checks the role again on every request.
 */
export default function AppLayout() {
  const { user } = useAuth();
  const pathname = usePathname();

  if (!user) return <Redirect href="/login" />;

  const inTechnicianArea = pathname.startsWith('/technician');
  if (user.role === 'TECHNICIAN' && !inTechnicianArea) {
    return <Redirect href="/technician/jobs" />;
  }
  if (user.role !== 'TECHNICIAN' && inTechnicianArea) {
    return <Redirect href="/customer/home" />;
  }

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#f8fafc' } }}>
      <Stack.Screen name="customer" />
      <Stack.Screen name="devices" />
      <Stack.Screen name="technician" />
    </Stack>
  );
}
