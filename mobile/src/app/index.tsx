import { Redirect } from 'expo-router';
import { homeRouteFor, useAuth } from '@/auth/auth-context';

export default function Index() {
  const { user } = useAuth();
  return <Redirect href={user ? homeRouteFor(user.role) : '/login'} />;
}
