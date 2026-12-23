import type { AuthUser, LoginInput, RegisterInput, UserRole } from '@homecare/shared';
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
  hasStoredRefreshToken,
  onSessionChange,
  refreshSession,
  register as apiRegister,
  signIn as apiSignIn,
  signOut as apiSignOut,
} from '../lib/api-client';
import {
  authenticateWithBiometric,
  biometricAvailable,
  isBiometricEnabled,
} from '../lib/biometric';
import { unregisterFromPush } from '../lib/push';

type Status = 'loading' | 'authenticated' | 'anonymous';

interface AuthContextValue {
  status: Status;
  user: AuthUser | null;
  signIn(input: LoginInput, options?: { persist?: boolean }): Promise<AuthUser>;
  register(input: RegisterInput, options?: { persist?: boolean }): Promise<AuthUser>;
  signOut(): Promise<void>;
  /** HC-46: mở khóa phiên đã lưu bằng vân tay / Face ID. Trả null nếu hủy hoặc lỗi. */
  unlockWithBiometric(): Promise<AuthUser | null>;
  /** HC-32: đổi tên xong thì lời chào và các màn khác hiện tên mới ngay, không chờ phiên gia hạn. */
  updateName(fullName: string): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** The app is for customers and technicians; admins use the web operations console. */
export function homeRouteFor(role: UserRole): '/customer/home' | '/technician/jobs' {
  return role === 'TECHNICIAN' ? '/technician/jobs' : '/customer/home';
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
    void (async () => {
      // HC-46: đã bật vân tay/Face ID và còn phiên đã lưu thì hỏi vân tay trước khi gia hạn token.
      if (
        (await isBiometricEnabled()) &&
        (await biometricAvailable()) &&
        (await hasStoredRefreshToken())
      ) {
        const ok = await authenticateWithBiometric();
        if (!ok) {
          // Hủy vân tay: giữ refresh token, hiện màn đăng nhập có nút mở khóa bằng vân tay.
          if (!cancelled) {
            setUser(null);
            setStatus('anonymous');
          }
          return;
        }
      }
      const next = await refreshSession();
      if (cancelled) return;
      setUser(next);
      setStatus(next ? 'authenticated' : 'anonymous');
    })();

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const unlockWithBiometric = useCallback(async () => {
    if (!(await isBiometricEnabled()) || !(await hasStoredRefreshToken())) return null;
    if (!(await authenticateWithBiometric())) return null;
    const next = await refreshSession();
    if (next) {
      setUser(next);
      setStatus('authenticated');
    }
    return next;
  }, []);

  const signIn = useCallback(async (input: LoginInput, options?: { persist?: boolean }) => {
    // apiSignIn rejects admin accounts before storing anything (see lib/api-client.ts).
    const next = await apiSignIn(input, options);
    setUser(next);
    setStatus('authenticated');
    return next;
  }, []);

  /** HC-88: đăng ký xong là có phiên luôn, đặt user để guard đưa vào trang chủ khách. */
  const register = useCallback(async (input: RegisterInput, options?: { persist?: boolean }) => {
    const next = await apiRegister(input, options);
    setUser(next);
    setStatus('authenticated');
    return next;
  }, []);

  const signOut = useCallback(async () => {
    // HC-93: gỡ push token khi phiên còn hiệu lực. Lỗi (mất mạng) thì vẫn đăng xuất: server không
    // gửi push tới phiên đã đăng xuất và tự xóa token của phiên đó.
    await unregisterFromPush().catch(() => undefined);
    await apiSignOut();
    setUser(null);
    setStatus('anonymous');
  }, []);

  const updateName = useCallback((fullName: string) => {
    setUser((current) => current && { ...current, fullName });
  }, []);

  const value = useMemo(
    () => ({ status, user, signIn, register, signOut, unlockWithBiometric, updateName }),
    [status, user, signIn, register, signOut, unlockWithBiometric, updateName],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
