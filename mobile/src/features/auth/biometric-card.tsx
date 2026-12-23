import { Fingerprint } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Switch, Text, View } from 'react-native';
import { hasStoredRefreshToken } from '@/lib/api-client';
import {
  biometricAvailable,
  disableBiometric,
  enableBiometric,
  isBiometricEnabled,
} from '@/lib/biometric';

/**
 * HC-46 · Thẻ "Mở khóa bằng vân tay / Face ID" trong Hồ sơ (dùng cho cả khách và thợ).
 * Chỉ bật được khi máy có cảm biến, đã đăng ký vân tay/Face ID và còn phiên "Ghi nhớ đăng nhập".
 */
export function BiometricCard() {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void (async () => {
      const [available, current] = await Promise.all([biometricAvailable(), isBiometricEnabled()]);
      if (!active) return;
      setSupported(available);
      setEnabled(current);
    })();
    return () => {
      active = false;
    };
  }, []);

  async function toggle() {
    if (busy) return;
    setMessage('');
    setError('');
    setBusy(true);
    try {
      if (enabled) {
        await disableBiometric();
        setEnabled(false);
        setMessage('Đã tắt mở khóa bằng vân tay / Face ID.');
        return;
      }
      if (!(await hasStoredRefreshToken())) {
        setError('Hãy bật "Ghi nhớ đăng nhập" khi đăng nhập để dùng vân tay / Face ID.');
        return;
      }
      const result = await enableBiometric();
      if (result === 'enabled') {
        setEnabled(true);
        setMessage('Đã bật. Lần sau mở app chỉ cần vân tay hoặc Face ID.');
      } else if (result === 'unavailable') {
        setError('Thiết bị này chưa bật vân tay / Face ID hoặc không có cảm biến.');
      } else {
        setError('Chưa xác thực được vân tay / Face ID. Vui lòng thử lại.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <View className="mt-6 rounded-3xl border border-slate-200 bg-white p-5">
      <View className="flex-row items-center gap-3">
        <View className="h-11 w-11 items-center justify-center rounded-2xl bg-indigo-100">
          <Fingerprint size={20} color="#4338ca" />
        </View>
        <View className="min-w-0 flex-1">
          <Text className="text-lg font-bold text-slate-950">Mở khóa bằng vân tay / Face ID</Text>
          <Text className="text-sm text-slate-500">
            Mở app lại mà không phải gõ mật khẩu. Hoạt động trên Android; iPhone cần bản build riêng
            (Expo Go không có Face ID).
          </Text>
        </View>
        {supported === null ? (
          <ActivityIndicator accessibilityLabel="Đang kiểm tra cảm biến" />
        ) : (
          <Switch
            accessibilityLabel="Mở khóa bằng vân tay hoặc Face ID"
            value={enabled}
            disabled={busy || !supported}
            onValueChange={() => void toggle()}
          />
        )}
      </View>
      {supported === false && (
        <Text className="mt-3 text-sm text-slate-500">
          Thiết bị này không có vân tay / Face ID đã đăng ký.
        </Text>
      )}
      {!!message && (
        <Text
          accessibilityLiveRegion="polite"
          className="mt-3 rounded-2xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-800"
        >
          {message}
        </Text>
      )}
      {!!error && (
        <Text
          accessibilityRole="alert"
          className="mt-3 rounded-2xl bg-rose-50 p-3 text-sm font-semibold text-rose-800"
        >
          {error}
        </Text>
      )}
    </View>
  );
}
