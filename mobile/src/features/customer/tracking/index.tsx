import { customerTrackingSchema, type CustomerTracking } from '@homecare/shared';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ArrowLeft, House, Wrench } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, ApiError } from '@/lib/api-client';
import { statusLabels } from '../schedule/schedule-state';
import { expireFix } from './expiry';
import { TrackingMap } from './TrackingMap';
import { useHardwareBack } from '@/lib/use-hardware-back';

function time(at: string) {
  return new Date(at).toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
export default function TrackingScreen() {
  const { bookingId } = useLocalSearchParams<{ bookingId?: string }>();
  // Trong Tabs, router.back() luôn về tab đầu (Tổng quan). Khách mở màn này từ chi tiết lịch
  // nên nút trên đầu màn và phím quay lại của Android đều phải trả về đúng lịch đó.
  const goBack = useCallback(
    () =>
      router.navigate({ pathname: '/customer/schedule', params: bookingId ? { bookingId } : {} }),
    [bookingId],
  );
  useHardwareBack(goBack);
  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      <View className="flex-row items-center gap-4 px-5 py-4">
        <Pressable accessibilityLabel="Quay lại" hitSlop={12} onPress={goBack}>
          <ArrowLeft size={22} color="#0f172a" />
        </Pressable>
        <Text className="text-xl font-bold text-slate-900">Theo dõi kỹ thuật viên</Text>
      </View>
      {typeof bookingId === 'string' && bookingId ? (
        <Tracking key={bookingId} id={bookingId} />
      ) : (
        <Text className="px-5">Chưa chọn lịch đặt.</Text>
      )}
    </SafeAreaView>
  );
}

function Tracking({ id }: { id: string }) {
  const [data, setData] = useState<CustomerTracking>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useFocusEffect(
    useCallback(() => {
      let generation = retry;
      let expiry: ReturnType<typeof setTimeout> | undefined;
      let request: AbortController | undefined;
      let timer: ReturnType<typeof setTimeout>;
      async function refresh(current: number) {
        const started = Date.now();
        const controller = new AbortController();
        request = controller;
        const timeout = setTimeout(() => controller.abort(), 15000);
        try {
          const result = customerTrackingSchema.parse(
            await api<unknown>('/bookings/' + encodeURIComponent(id) + '/tracking', {
              signal: controller.signal,
            }),
          );
          if (current !== generation) return;
          clearTimeout(expiry);
          setData(result);
          if (result.location)
            expiry = expireFix(result.location.validForMs, started, () => {
              if (current === generation)
                setData((previous) => previous && { ...previous, location: null });
            });
          setError('');
          if (result.status !== 'EN_ROUTE') return;
        } catch (e) {
          if (current !== generation) return;
          setData(undefined);
          if (e instanceof ApiError && e.status >= 400 && e.status < 405) {
            setError('Không thể truy cập lịch đặt này.');
            return;
          }
          setError('Mất kết nối. Đang thử lại…');
        } finally {
          clearTimeout(timeout);
        }
        timer = setTimeout(() => void refresh(current), 5000);
      }
      function stop() {
        generation++;
        request?.abort();
        clearTimeout(expiry);
        clearTimeout(timer);
      }
      function change(active: boolean) {
        stop();
        setData(undefined);
        setError('');
        if (active) void refresh(generation);
      }
      change(AppState.currentState !== 'background');
      const sub = AppState.addEventListener('change', (s) => change(s === 'active'));
      return () => {
        stop();
        sub.remove();
      };
    }, [id, retry]),
  );

  if (error)
    return (
      <View className="items-center gap-4 p-8">
        <Text>{error}</Text>
        <Pressable onPress={() => setRetry(retry + 1)}>
          <Text className="font-bold text-emerald-700">Thử lại</Text>
        </Pressable>
      </View>
    );
  if (!data) return <ActivityIndicator accessibilityLabel="Đang tải lịch đặt" color="#047857" />;
  const { location, status, history } = data;
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 32, gap: 16 }}>
      <View className="rounded-3xl bg-white p-4 gap-3">
        <Text className="text-xs font-semibold text-slate-500">LỊCH ĐẶT · {data.code}</Text>
        <Text className="text-lg font-bold text-slate-900">{statusLabels[status]}</Text>
        {status === 'EN_ROUTE' && (
          <>
            <View className="flex-row items-center justify-between flex-wrap gap-1">
              <Text className="font-bold text-emerald-700">
                {location
                  ? location.etaSeconds < 60
                    ? 'Sắp đến'
                    : 'Dự kiến còn ' + Math.ceil(location.etaSeconds / 60) + ' phút'
                  : 'Đang chờ tín hiệu GPS'}
              </Text>
              {location && (
                <Text className="text-xs text-slate-500">GPS lúc {time(location.at)}</Text>
              )}
            </View>
            <TrackingMap {...data} />
            <View className="flex-row gap-2 items-center justify-center">
              <House size={16} color="#0f172a" />
              <Text className="mr-3 text-sm">Điểm hẹn</Text>
              <Wrench size={16} color="#059669" />
              <Text className="text-sm">Kỹ thuật viên</Text>
            </View>
          </>
        )}
      </View>
      <View className="rounded-3xl bg-white p-5">
        <Text className="text-lg font-bold mb-4 text-slate-900">Tiến trình dịch vụ</Text>
        {!history.length && <Text>Chưa có lịch sử trạng thái.</Text>}
        {history.map((item, i) => {
          const last = i === history.length - 1;
          return (
            <View key={i} className="flex-row gap-3">
              <View className="items-center pt-1">
                <View
                  className={
                    last
                      ? 'h-3 w-3 rounded-full bg-emerald-600'
                      : 'h-3 w-3 rounded-full bg-slate-300'
                  }
                />
                {!last && <View className="flex-1 w-0.5 bg-slate-200" />}
              </View>
              <View className="flex-1 pb-4">
                <Text
                  className={last ? 'font-bold text-emerald-700' : 'font-medium text-slate-700'}
                >
                  {statusLabels[item.status]}
                </Text>
                <Text className="mt-1 text-xs text-slate-500">
                  {time(item.at)} · {new Date(item.at).toLocaleDateString('vi-VN')}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}
