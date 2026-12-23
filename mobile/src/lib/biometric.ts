import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';

/**
 * HC-46: mở khóa app bằng vân tay / Face ID. Cờ bật/tắt nằm trong SecureStore; refresh token vẫn
 * ở khóa riêng của api-client (không đổi ADR-0004). Thiết bị không có cảm biến hoặc chưa đăng ký
 * vân tay/Face ID thì không bật được.
 */
const BIOMETRIC_KEY = 'homecare.biometric_enabled';

export type EnableBiometricResult = 'enabled' | 'unavailable' | 'cancelled';

export async function biometricAvailable(): Promise<boolean> {
  try {
    const [hardware, enrolled] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
    ]);
    return hardware && enrolled;
  } catch {
    return false;
  }
}

export async function isBiometricEnabled(): Promise<boolean> {
  const value = await SecureStore.getItemAsync(BIOMETRIC_KEY).catch(() => null);
  return value === '1';
}

export async function authenticateWithBiometric(): Promise<boolean> {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Mở khóa HomeCare',
      cancelLabel: 'Hủy',
      disableDeviceFallback: false,
    });
    return result.success === true;
  } catch {
    return false;
  }
}

/** Bật vân tay/Face ID: cần cả phần cứng lẫn một lần xác thực thành công. */
export async function enableBiometric(): Promise<EnableBiometricResult> {
  if (!(await biometricAvailable())) return 'unavailable';
  if (!(await authenticateWithBiometric())) return 'cancelled';
  await SecureStore.setItemAsync(BIOMETRIC_KEY, '1').catch(() => undefined);
  return 'enabled';
}

export async function disableBiometric(): Promise<void> {
  await SecureStore.deleteItemAsync(BIOMETRIC_KEY).catch(() => undefined);
}
