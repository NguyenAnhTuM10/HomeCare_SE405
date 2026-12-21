import type { NotificationPreferences } from '@homecare/shared';
import { useFocusEffect } from 'expo-router';
import { Bell, BellOff, Check } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Pressable, Text, View } from 'react-native';
import { ApiError } from '@/lib/api-client';
import { pushPermissionBlocked } from '@/lib/push';
import { getNotificationPreferences, saveNotificationPreferences } from './notifications-api';

/** Ba tùy chọn trong Hồ sơ, đúng thứ tự và chữ của prototype (notifications.md mục 4.2). */
const OPTIONS: { key: keyof NotificationPreferences; label: string }[] = [
  { key: 'visitReminder', label: 'Nhắc lịch trước khi kỹ thuật viên đến' },
  { key: 'quote', label: 'Báo giá sau khi kiểm tra' },
  { key: 'maintenanceDue', label: 'Cảnh báo đến hạn bảo trì vật dụng' },
];

function errorMessage(failure: unknown) {
  return failure instanceof ApiError
    ? failure.message
    : 'Không thể kết nối máy chủ. Vui lòng thử lại.';
}

/**
 * HC-93 · Báo khi máy đang chặn thông báo của app (người dùng từ chối quyền, hoặc tắt trong cài đặt):
 * khi đó không có push dù tùy chọn đang bật. Kiểm tra lại mỗi lần màn hiện ra hoặc app quay lại.
 */
export function PushPermissionNotice() {
  const [blocked, setBlocked] = useState(false);

  const check = useCallback(() => {
    pushPermissionBlocked()
      .then(setBlocked)
      .catch(() => undefined);
  }, []);

  useFocusEffect(check);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => subscription.remove();
  }, [check]);

  if (!blocked) return null;

  return (
    <View className="mt-6 gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
      <View className="flex-row items-start gap-2">
        <BellOff size={18} color="#b45309" />
        <Text className="flex-1 text-sm leading-5 text-amber-800">
          Máy đang chặn thông báo của HomeCare nên bạn sẽ không nhận được thông báo khi không mở ứng
          dụng.
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={() => void Linking.openSettings()}
        className="h-10 items-center justify-center rounded-xl bg-amber-600 active:bg-amber-700"
      >
        <Text className="text-sm font-bold text-white">Mở cài đặt thông báo</Text>
      </Pressable>
    </View>
  );
}

/**
 * HC-93 · Thẻ "Thông báo" trong Hồ sơ khách: 3 tùy chọn như prototype
 * (`legacy/web/src/features/profile/ProfileApp.jsx`). Tắt một tùy chọn thì server không gửi push và
 * email của loại đó, thông báo vẫn có trong màn Chuông.
 */
export function NotificationPreferencesCard() {
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null);
  const [error, setError] = useState('');
  const latest = useRef<NotificationPreferences | null>(null);
  const version = useRef(0);

  const load = useCallback(async () => {
    const current = ++version.current;
    try {
      const result = await getNotificationPreferences();
      if (current !== version.current) return;
      latest.current = result;
      setPreferences(result);
    } catch (failure) {
      if (current === version.current) setError(errorMessage(failure));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      setError('');
      void load();
    }, [load]),
  );

  async function toggle(key: keyof NotificationPreferences) {
    const base = latest.current;
    if (!base) return;
    // Gửi đủ 3 cờ, tính từ lần bấm gần nhất để hai lần bấm nhanh không ghi đè nhau.
    const next = { ...base, [key]: !base[key] };
    latest.current = next;
    setPreferences(next);
    setError('');
    const current = ++version.current;
    try {
      const saved = await saveNotificationPreferences(next);
      if (current !== version.current) return;
      latest.current = saved;
      setPreferences(saved);
    } catch (failure) {
      if (current !== version.current) return;
      setError(errorMessage(failure));
      // Không chắc server đã lưu hay chưa: hiện lại đúng giá trị trên server.
      void load();
    }
  }

  return (
    <>
      <View className="mt-6 rounded-2xl border border-slate-200 bg-white p-5">
        <View className="flex-row items-center gap-3">
          <View className="h-10 w-10 items-center justify-center rounded-md bg-slate-100">
            <Bell size={20} color="#334155" />
          </View>
          <Text className="text-lg font-bold text-slate-950">Thông báo</Text>
        </View>

        <View className="mt-4 gap-3">
          {preferences ? (
            OPTIONS.map(({ key, label }) => {
              const checked = preferences[key];
              return (
                <Pressable
                  key={key}
                  accessibilityRole="checkbox"
                  aria-checked={checked}
                  onPress={() => void toggle(key)}
                  className="flex-row items-start gap-3 border border-slate-200 bg-slate-50 p-3 active:bg-slate-100"
                >
                  <View
                    className={`mt-0.5 h-4 w-4 items-center justify-center rounded-sm border ${checked ? 'border-cyan-600 bg-cyan-600' : 'border-slate-400 bg-white'}`}
                  >
                    {checked ? <Check size={12} color="#ffffff" strokeWidth={3} /> : null}
                  </View>
                  <Text className="flex-1 text-sm font-semibold leading-5 text-slate-700">
                    {label}
                  </Text>
                </Pressable>
              );
            })
          ) : error ? null : (
            <ActivityIndicator accessibilityLabel="Đang tải tùy chọn thông báo" />
          )}
          {error && preferences ? (
            <Text accessibilityRole="alert" className="text-sm text-rose-700">
              {error}
            </Text>
          ) : null}
          {error && !preferences ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setError('');
                void load();
              }}
            >
              <Text className="text-sm text-rose-700">
                {error} <Text className="font-bold">Tải lại</Text>
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      <PushPermissionNotice />
    </>
  );
}
