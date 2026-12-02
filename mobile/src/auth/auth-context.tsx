import type { AuthUser, LoginInput, UserRole } from '@homecare/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  ApiError,
  onSessionChange,
  refreshSession,
  signIn as apiSignIn,
  signOut as apiSignOut,
} from '../lib/api-client';

type Status = 'loading' | 'authenticated' | 'anonymous';

interface AuthContextValue {
  status: Status;
  user: AuthUser | null;
  signIn(input: LoginInput, options?: { persist?: boolean }): Promise<AuthUser>;
  signOut(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** The app is for customers and technicians; admins use the web operations console. */
export function homeRouteFor(role: UserRole): '/customer/home' | '/technician/dashboard' {
  return role === 'TECHNICIAN' ? '/technician/dashboard' : '/customer/home';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [status, setStatus] = useState<Status>('loading');

  useEffect(() => {
    const unsubscribe = onSessionChange((next) => {
      setUser(next);
      setStatus(next ? 'authenticated' : 'anonymous');
    });

    let cancelled = false;
    void refreshSession().then((next) => {
      if (cancelled) return;
      setUser(next);
      setStatus(next ? 'authenticated' : 'anonymous');
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (input: LoginInput, options?: { persist?: boolean }) => {
    const next = await apiSignIn(input, options);
    if (next.role === 'ADMIN') {
      // Do not leave an admin session on a device: revoke it and point at the web console.
      await apiSignOut();
      throw new ApiError(403, 'FORBIDDEN', 'Tài khoản quản trị chỉ dùng trên trang quản trị web.');
    }
    setUser(next);
    setStatus('authenticated');
    return next;
  }, []);

  const signOut = useCallback(async () => {
    await apiSignOut();
    setUser(null);
    setStatus('anonymous');
  }, []);

  const value = useMemo(() => ({ status, user, signIn, signOut }), [status, user, signIn, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
