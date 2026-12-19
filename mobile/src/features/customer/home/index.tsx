import type { RecommendationItem, RecommendationResponse } from '@homecare/shared';
import * as Location from 'expo-location';
import { Link, router, useFocusEffect } from 'expo-router';
import {
  AlertTriangle,
  CalendarClock,
  ClipboardList,
  CloudRain,
  Home,
  MapPin,
  Plus,
  Sparkles,
  Sun,
  TrendingUp,
  Wrench,
  WalletCards,
} from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/auth/auth-context';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { api, ApiError } from '@/lib/api-client';

interface Coords {
  lat: number;
  lng: number;
}

function errorMessage(cause: unknown) {
  return cause instanceof ApiError ? cause.message : 'Không thể tải gợi ý. Vui lòng thử lại.';
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(value);
}

function reasonIcon(code: string) {
  switch (code) {
    case 'DEVICE_HEALTH_LOW':
    case 'DEVICE_DUE':
      return <AlertTriangle size={16} color="#b45309" />;
    case 'REMINDER_DUE':
      return <CalendarClock size={16} color="#0369a1" />;
    case 'HISTORY_FREQUENT':
      return <ClipboardList size={16} color="#4338ca" />;
    case 'AREA_TREND':
      return <TrendingUp size={16} color="#047857" />;
    case 'WEATHER_HOT':
      return <Sun size={16} color="#c2410c" />;
    case 'WEATHER_RAIN':
      return <CloudRain size={16} color="#0369a1" />;
    case 'NEARBY_TECHNICIANS':
      return <MapPin size={16} color="#7c3aed" />;
    default:
      return <Sparkles size={16} color="#475569" />;
  }
}

function QuickAction({
  icon,
  title,
  detail,
  onPress,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="min-w-0 flex-1 basis-[45%] gap-2 rounded-2xl border border-slate-200 bg-white p-4 active:bg-slate-50"
    >
      <View className="h-10 w-10 items-center justify-center rounded-xl bg-slate-100">{icon}</View>
      <Text className="font-bold text-slate-950">{title}</Text>
      <Text className="text-sm text-slate-500">{detail}</Text>
    </Pressable>
  );
}

function RecommendationCard({ item }: { item: RecommendationItem }) {
  return (
    <View className="gap-3 rounded-2xl border border-slate-200 bg-white p-4">
      <View className="flex-row items-start justify-between gap-3">
        <View className="min-w-0 flex-1">
          <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">
            {item.service.domain === 'CLEANING'
              ? 'Vệ sinh'
              : item.service.domain === 'REPAIR'
                ? 'Sửa chữa'
                : 'Thiết bị'}
          </Text>
          <Text className="mt-1 text-lg font-bold text-slate-950">{item.service.title}</Text>
          <Text className="mt-1 text-sm leading-5 text-slate-500">{item.service.subtitle}</Text>
        </View>
        <View className="shrink-0 rounded-full bg-emerald-50 px-3 py-1">
          <Text className="text-xs font-bold text-emerald-700">{item.score}% phù hợp</Text>
        </View>
      </View>

      {item.reasons.length > 0 && (
        <View className="gap-2 rounded-2xl bg-slate-50 p-3">
          {item.reasons.map((reason) => (
            <View key={`${reason.code}-${reason.text}`} className="flex-row items-start gap-2">
              <View className="mt-0.5">{reasonIcon(reason.code)}</View>
              <Text className="flex-1 text-sm leading-5 text-slate-600">{reason.text}</Text>
            </View>
          ))}
        </View>
      )}

      <View className="flex-row items-center justify-between gap-3">
        <View className="min-w-0 flex-1">
          <Text className="font-bold text-slate-950">{formatCurrency(item.service.basePrice)}</Text>
          <Text className="text-sm text-slate-500">
            {item.service.durationMin} phút
            {item.service.responseLabel ? ` • ${item.service.responseLabel}` : ''}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/customer/booking')}
          className="h-10 flex-row items-center gap-1.5 rounded-xl bg-slate-950 px-3 active:bg-slate-800"
        >
          <Plus size={16} color="#ffffff" />
          <Text className="text-sm font-bold text-white">Đặt lịch</Text>
        </Pressable>
      </View>
    </View>
  );
}

export default function CustomerHomeScreen() {
  const { user } = useAuth();
  const [data, setData] = useState<RecommendationResponse | null>(null);
  const [coords, setCoords] = useState<Coords | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const query = coords ? `?lat=${coords.lat}&lng=${coords.lng}&limit=5` : '?limit=5';
      setData(await api<RecommendationResponse>(`/recommendations${query}`));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [coords]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // Chỉ dùng vị trí khi khách đã cấp quyền trước đó; chưa cấp thì không hỏi tự động.
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (permission.status !== 'granted') return;
        const position = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        if (active) {
          setCoords({ lat: position.coords.latitude, lng: position.coords.longitude });
        }
      } catch {
        // Không lấy được vị trí lúc mở app thì vẫn hiển thị gợi ý không có thời tiết/khu vực.
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function enableLocation() {
    if (locating) return;
    setLocating(true);
    setLocationNotice(null);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        setLocationNotice(
          'Bạn chưa cấp quyền vị trí. Gợi ý vẫn chạy từ thiết bị và lịch sử đặt lịch.',
        );
        return;
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      setCoords({ lat: position.coords.latitude, lng: position.coords.longitude });
      setLocationNotice('Đã dùng vị trí để gợi ý theo thời tiết và khu vực.');
    } catch {
      setLocationNotice('Không lấy được vị trí. Bạn vẫn có thể xem gợi ý từ thiết bị và lịch sử.');
    } finally {
      setLocating(false);
    }
  }

  const firstName = user?.fullName?.trim().split(/\s+/).at(-1) ?? 'bạn';

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-50">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-4 px-4 py-5 pb-8"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load();
            }}
          />
        }
      >
        <View className="overflow-hidden rounded-3xl bg-slate-950 p-5 text-white">
          <View className="flex-row items-center justify-between gap-3">
            <View className="flex-row items-center gap-2 rounded-full bg-white/10 px-3 py-1">
              <Sparkles size={16} color="#bae6fd" />
              <Text className="text-sm font-semibold text-sky-100">Tổng quan HomeCare</Text>
            </View>
            <NotificationBell />
          </View>
          <Text
            accessibilityRole="header"
            className="mt-5 text-3xl font-bold leading-tight text-white"
          >
            Xin chào {firstName}, ngôi nhà hôm nay thế nào?
          </Text>
          <Text className="mt-3 text-sm leading-6 text-slate-300">
            Theo dõi thiết bị, lịch dịch vụ và gợi ý chăm sóc phù hợp với ngữ cảnh của bạn.
          </Text>
          <View className="mt-5 flex-row flex-wrap gap-2">
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/customer/booking')}
              className="h-11 flex-row items-center gap-2 rounded-xl bg-white px-4 active:bg-sky-50"
            >
              <ClipboardList size={18} color="#020617" />
              <Text className="text-sm font-bold text-slate-950">Đặt dịch vụ</Text>
            </Pressable>
            <Link href="/devices" asChild>
              <Pressable
                accessibilityRole="button"
                className="h-11 flex-row items-center gap-2 rounded-xl border border-white/20 px-4 active:bg-white/10"
              >
                <Home size={18} color="#ffffff" />
                <Text className="text-sm font-bold text-white">Xem thiết bị</Text>
              </Pressable>
            </Link>
          </View>
        </View>

        <View className="flex-row flex-wrap gap-2">
          <QuickAction
            icon={<Sparkles size={20} color="#047857" />}
            title="Đặt vệ sinh"
            detail="Cleaning"
            onPress={() => router.push('/customer/cleaning')}
          />
          <QuickAction
            icon={<Wrench size={20} color="#b45309" />}
            title="Sửa chữa"
            detail="Repair"
            onPress={() => router.push('/customer/repair')}
          />
          <QuickAction
            icon={<Home size={20} color="#0369a1" />}
            title="Thiết bị"
            detail="Sức khỏe & bảo trì"
            onPress={() => router.push('/devices')}
          />
          <QuickAction
            icon={<WalletCards size={20} color="#6d28d9" />}
            title="Thanh toán"
            detail="Payment"
            onPress={() => router.push('/customer/payment')}
          />
        </View>

        <View className="gap-3 rounded-3xl border border-slate-200 bg-white p-4">
          <View className="flex-row items-start justify-between gap-3">
            <View className="min-w-0 flex-1">
              <Text className="text-lg font-bold text-slate-950">Gợi ý cho bạn</Text>
              <Text className="mt-1 text-sm text-slate-500">
                Dựa trên thiết bị, lịch sử đặt lịch và ngữ cảnh khu vực.
              </Text>
            </View>
            <View className="h-10 w-10 items-center justify-center rounded-2xl bg-amber-100">
              <Sparkles size={20} color="#b45309" />
            </View>
          </View>

          <View className="flex-row flex-wrap items-center gap-2">
            <View className="flex-row items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1">
              <MapPin size={15} color="#475569" />
              <Text className="text-sm font-semibold text-slate-700">
                {data?.location.used
                  ? (data.location.district ?? 'Khu vực của bạn')
                  : 'Chưa dùng vị trí'}
              </Text>
            </View>
            {data?.weather && (
              <View className="flex-row items-center gap-1.5 rounded-full bg-sky-50 px-3 py-1">
                <Sun size={15} color="#0369a1" />
                <Text className="text-sm font-semibold text-sky-700">
                  {data.weather.description} · {Math.round(data.weather.temperatureC)}°C
                </Text>
              </View>
            )}
            {data?.weather && data.weather.precipitationMm >= 1 && (
              <View className="flex-row items-center gap-1.5 rounded-full bg-sky-50 px-3 py-1">
                <CloudRain size={15} color="#0369a1" />
                <Text className="text-sm font-semibold text-sky-700">
                  Mưa {data.weather.precipitationMm.toFixed(1)} mm
                </Text>
              </View>
            )}
          </View>

          {!data?.location.used && (
            <View className="gap-2 rounded-2xl bg-slate-50 p-3">
              <Text className="text-sm leading-5 text-slate-600">
                Bật vị trí để gợi ý theo thời tiết, xu hướng khu vực và kỹ thuật viên gần bạn. Vị
                trí chỉ dùng khi bạn đồng ý.
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: locating }}
                disabled={locating}
                onPress={() => void enableLocation()}
                className={`h-10 flex-row items-center justify-center gap-2 rounded-xl ${
                  locating ? 'bg-slate-300' : 'bg-slate-950'
                }`}
              >
                <MapPin size={16} color="#ffffff" />
                <Text className="text-sm font-bold text-white">
                  {locating ? 'Đang lấy vị trí...' : 'Dùng vị trí của tôi'}
                </Text>
              </Pressable>
            </View>
          )}

          {!!locationNotice && (
            <Text accessibilityLiveRegion="polite" className="text-sm leading-5 text-amber-700">
              {locationNotice}
            </Text>
          )}
          {error && (
            <Text
              accessibilityRole="alert"
              className="rounded-2xl bg-rose-50 p-3 text-sm text-rose-800"
            >
              {error}
            </Text>
          )}

          {loading ? (
            <ActivityIndicator accessibilityLabel="Đang tải gợi ý" />
          ) : data && data.items.length > 0 ? (
            <View className="gap-3">
              {data.items.map((item) => (
                <RecommendationCard key={item.service.id} item={item} />
              ))}
            </View>
          ) : (
            !error && (
              <Text className="text-sm text-slate-500">
                Chưa có gợi ý phù hợp. Hãy thêm thiết bị hoặc đặt lịch để nhận gợi ý tốt hơn.
              </Text>
            )
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
