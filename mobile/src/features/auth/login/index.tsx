/**
 * Màn đăng nhập cho cả khách và kỹ thuật viên, giao diện Sương sớm (khung chung ở ../auth-frame.tsx).
 * Đăng nhập, ghi nhớ và mở khóa vân tay gọi qua useAuth; server quyết định vai trò, app chỉ chuyển đúng khu vực.
 */
import { router } from 'expo-router';
import { Check, Fingerprint, Lock, Mail } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';

import { homeRouteFor, useAuth } from '@/auth/auth-context';
import { ApiError, hasStoredRefreshToken } from '@/lib/api-client';
import { biometricAvailable, enableBiometric, isBiometricEnabled } from '@/lib/biometric';
import { Button, Field, Fonts, Icon, Press, Spacing, T, useTheme } from '@/ui';
import { AuthFrame, useAuthFrame } from '../auth-frame';
import { PasswordEye } from '../password-eye';

export default function LoginScreen() {
  const { user, signIn, unlockWithBiometric } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [canBiometric, setCanBiometric] = useState(false);
  // Đã bấm nút vân tay khi máy chưa có phiên lưu: đăng nhập mật khẩu xong thì bật luôn cho lần sau.
  const [enableAfter, setEnableAfter] = useState(false);
  const [message, setMessage] = useState('');
  const frame = useAuthFrame();
  const identifierInput = useRef<TextInputInstance>(null);
  const passwordInput = useRef<TextInputInstance>(null);

  // Navigate only after the guards have re-rendered with the new session (the target tabs exist).
  useEffect(() => {
    if (user) router.replace(homeRouteFor(user.role));
  }, [user]);

  // Máy có vân tay/Face ID thì nút luôn hiện, vì hộp hỏi tự bật lúc mở app có khi không lên hoặc lỡ bị tắt.
  useEffect(() => {
    let active = true;
    void biometricAvailable().then((ok) => {
      if (active) setCanBiometric(ok);
    });
    return () => {
      active = false;
    };
  }, []);

  const biometricUnlock = async () => {
    setUnlockBusy(true);
    setMessage('');
    try {
      // Đăng xuất là xóa phiên trên máy, nên vân tay chỉ mở được phiên đã lưu, không thay được mật khẩu.
      if (!(await isBiometricEnabled()) || !(await hasStoredRefreshToken())) {
        setEnableAfter(true);
        setRemember(true);
        setMessage(
          'Nhập mật khẩu một lần này. Đăng nhập xong HomeCare bật vân tay cho các lần sau.',
        );
        return;
      }
      const next = await unlockWithBiometric();
      if (!next) setMessage('Chưa mở khóa được. Vui lòng thử lại hoặc đăng nhập bằng mật khẩu.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const submit = async () => {
    const cleanIdentifier = identifier.trim();
    if (cleanIdentifier.length < 3) {
      setMessage('Vui lòng nhập email hoặc mã kỹ thuật viên.');
      return;
    }
    if (!password) {
      setMessage('Vui lòng nhập mật khẩu.');
      return;
    }

    setBusy(true);
    setMessage('');
    try {
      await signIn({ identifier: cleanIdentifier, password }, { persist: remember });
      if (enableAfter && remember && !(await isBiometricEnabled())) void enableBiometric();
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  // Câu lỗi ở lại tới khi sửa ô hoặc gửi lại: thông báo khóa tạm cần đủ thời gian để đọc.
  const type = (set: (text: string) => void) => (text: string) => {
    set(text);
    setMessage('');
  };

  return (
    <AuthFrame
      frame={frame}
      tab="login"
      title="Chào bạn trở lại"
      line="Đăng nhập HomeCare để xem lịch hẹn của bạn."
      error={message}
      action={<Button label="Đăng nhập" loading={busy} onPress={() => void submit()} />}
      extraAction={
        canBiometric ? (
          <Button
            label="Đăng nhập bằng vân tay / Face ID"
            variant="secondary"
            icon={Fingerprint}
            loading={unlockBusy}
            onPress={() => void biometricUnlock()}
          />
        ) : null
      }
      after={
        <Press
          accessibilityRole="link"
          onPress={() => router.push('/technician-apply')}
          style={styles.apply}
        >
          <T kind="small" color="textSecondary" style={styles.center}>
            Muốn làm kỹ thuật viên?{' '}
            <T kind="small" color="primary" style={styles.strong}>
              Đăng ký tại đây
            </T>
          </T>
        </Press>
      }
    >
      <Field
        ref={identifierInput}
        label="Email hoặc mã nhân sự"
        icon={Mail}
        value={identifier}
        onChangeText={type(setIdentifier)}
        onFocus={() => frame.onFieldFocus(identifierInput.current)}
        placeholder="email hoặc TECH-088"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => passwordInput.current?.focus()}
      />
      <Field
        ref={passwordInput}
        label="Mật khẩu"
        icon={Lock}
        trailing={
          <PasswordEye shown={showPassword} onToggle={() => setShowPassword((on) => !on)} />
        }
        value={password}
        onChangeText={type(setPassword)}
        onFocus={() => frame.onFieldFocus(passwordInput.current)}
        placeholder="••••••••"
        secureTextEntry={!showPassword}
        autoCapitalize="none"
        autoComplete="current-password"
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
      />
      <View style={styles.options}>
        <Remember checked={remember} onToggle={() => setRemember((on) => !on)} />
        <Press
          accessibilityRole="link"
          onPress={() => router.push('/forgot-password')}
          style={styles.forgot}
        >
          <T kind="small" color="primary" style={styles.strong}>
            Quên mật khẩu?
          </T>
        </Press>
      </View>
    </AuthFrame>
  );
}

function Remember({ checked, onToggle }: { checked: boolean; onToggle: () => void }) {
  const theme = useTheme();
  return (
    <Press
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      aria-checked={checked}
      onPress={onToggle}
      style={styles.remember}
    >
      <View
        style={[
          styles.box,
          {
            backgroundColor: checked ? theme.primary : theme.card,
            borderColor: checked ? theme.primary : theme.textSecondary,
          },
        ]}
      >
        {checked ? <Icon icon={Check} size="sm" color="onPrimary" /> : null}
      </View>
      <T kind="small">Ghi nhớ đăng nhập</T>
    </Press>
  );
}

/** Field-level validation messages from the API beat the generic summary. */
function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    return error.details?.[0]?.message ?? error.message;
  }
  return error instanceof Error ? error.message : 'Không thể đăng nhập.';
}

const styles = StyleSheet.create({
  options: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: Spacing.two,
  },
  remember: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 48 },
  box: {
    width: 24,
    height: 24,
    borderRadius: 8,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  forgot: { minHeight: 48, justifyContent: 'center' },
  apply: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  center: { textAlign: 'center' },
  // Đậm bằng đổi font, không dùng fontWeight: Android rơi về font hệ thống.
  strong: { fontFamily: Fonts.bodyBold },
});
