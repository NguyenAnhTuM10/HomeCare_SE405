import { Redirect } from 'expo-router';
import { homeRouteFor, useAuth } from '@/auth/auth-context';

/** Entry screen for a signed-in user: the role decides which tab navigator opens. */
export default function AppIndex() {
  const { user } = useAuth();
  return <Redirect href={homeRouteFor(user?.role ?? 'CUSTOMER')} />;
}
