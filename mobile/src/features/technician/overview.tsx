import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useFocusEffect } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { technicianOverviewSchema, type TechnicianOverview } from '@homecare/shared';
import { api } from '@/lib/api-client';

// Both tabs wait for an in-flight update before reading the current user's profile.
let pending: Promise<unknown> | undefined;

export function Overview({
  title,
  children,
  footer,
}: {
  title: string;
  children: (data: TechnicianOverview) => ReactNode;
  footer?: ReactNode;
}) {
  const [data, setData] = useState<TechnicianOverview>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const id = ++generation.current;
    setError('');
    try {
      await pending?.catch(() => undefined);
      if (id !== generation.current) return;
      const result = technicianOverviewSchema.parse(await api('/technician/me'));
      if (id === generation.current) setData(result);
    } catch {
      if (id === generation.current) setError('Không tải được thông tin kỹ thuật viên.');
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      setData(undefined);
      void reload();
      return () => {
        generation.current++;
      };
    }, [reload]),
  );
  async function toggle(isOnline: boolean) {
    if (pending) return;
    const id = generation.current;
    setSaving(true);
    setError('');
    try {
      pending = api('/technician/me/online', { method: 'PATCH', body: { isOnline } });
      await pending;
      if (id !== generation.current) return;
      setData((previous) => previous && { ...previous, isOnline });
    } catch {
      if (id !== generation.current) return;
      setError('Không cập nhật được trạng thái. Hãy kiểm tra lại kết nối.');
    } finally {
      pending = undefined;
      setSaving(false);
    }
  }
  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-slate-50">
      <ScrollView contentContainerClassName="mx-auto w-full max-w-2xl gap-5 px-5 py-6">
        <Text accessibilityRole="header" className="text-2xl font-bold text-slate-950">
          {title}
        </Text>
        {error ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void reload()}
            className="rounded-2xl bg-rose-50 p-4"
          >
            <Text className="text-rose-800">{error} Tải lại</Text>
          </Pressable>
        ) : null}
        {!data && !error ? <ActivityIndicator color="#0284c7" /> : null}
        {data && (
          <>
            <View className="flex-row items-center gap-3 rounded-3xl border border-slate-200 bg-white p-5">
              <View className="flex-1 gap-1">
                <Text className="text-base font-bold text-slate-950">Nhận việc</Text>
                <Text
                  className={
                    data.isOnline && !data.dispatchSuspended ? 'text-emerald-700' : 'text-slate-500'
                  }
                >
                  {data.dispatchSuspended
                    ? 'Điều phối đang tạm ngưng'
                    : data.isOnline
                      ? 'Đang bật'
                      : 'Đã tắt'}
                </Text>
              </View>
              <Switch
                accessibilityLabel="Nhận việc"
                // Khai cả màu lúc tắt: để trống thì nền nút gạt chìm vào thẻ trắng, chỉ còn thấy chấm tròn.
                trackColor={{ false: '#cbd5e1', true: '#0284c7' }}
                disabled={saving}
                value={data.isOnline}
                onValueChange={(value) => void toggle(value)}
              />
            </View>
            {children(data)}
          </>
        )}
        {footer}
      </ScrollView>
    </SafeAreaView>
  );
}
