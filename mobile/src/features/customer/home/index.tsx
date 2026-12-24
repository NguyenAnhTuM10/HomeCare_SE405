import type {
  CustomerHomeOverview,
  HomeOverviewAlert,
  HomeOverviewBooking,
  HomeOverviewDevice,
  HomeOverviewPayment,
  RecommendationItem,
  RecommendationResponse,
} from '@homecare/shared';
import * as Location from 'expo-location';
import { Link, router, useFocusEffect } from 'expo-router';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CalendarClock,
  ChevronRight,
  ClipboardList,
  CloudRain,
  CreditCard,
  Home,
  MapPin,
  PackageCheck,
  Plus,
  Sparkles,
  Sun,
  TrendingUp,
  UserRound,
  WalletCards,
  Wrench,
} from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/auth/auth-context';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { api, ApiError } from '@/lib/api-client';
import { statusLabels } from '../schedule/schedule-state';

interface Coords {
  lat: number;
  lng: number;
}

const toneBg: Record<string, string> = {
  sky: 'bg-sky-50',
  indigo: 'bg-indigo-50',
  rose: 'bg-rose-50',
  emerald: 'bg-emerald-50',
  amber: 'bg-amber-50',
  violet: 'bg-violet-50',
};

const barTone: Record<string, string> = {
  emerald: 'bg-emerald-500',
  sky: 'bg-sky-500',
  amber: 'bg-amber-500',
  rose: 'bg-rose-500',
};

const paymentStatusLabels: Record<string, string> = {
  PENDING: 'Chờ thanh toán',
  SUCCEEDED: 'Thành công',
  FAILED: 'Thất bại',
  CANCELLED: 'Đã hủy',
  EXPIRED: 'Hết hạn',
  REFUNDED: 'Đã hoàn tiền',
};

function errorMessage(cause: unknown, fallback: string) {
  return cause instanceof ApiError ? cause.message : fallback;
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(value);
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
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

function StatCard({
  icon,
  label,
  value,
  detail,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  detail: string;
  tone: string;
}) {
  return (
    <View className="min-w-0 flex-1 basis-[45%] gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <View
        className={`h-10 w-10 items-center justify-center rounded-xl ${toneBg[tone] ?? 'bg-slate-100'}`}
      >
        {icon}
      </View>
      <Text className="text-sm font-semibold text-slate-500">{label}</Text>
      <Text className="text-2xl font-bold text-slate-950">{value}</Text>
      <Text className="text-xs leading-4 text-slate-500">{detail}</Text>
    </View>
  );
}

function ActionCard({
  icon,
  title,
  detail,
  tone,
  onPress,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
  tone: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      className="min-w-0 flex-1 basis-[45%] gap-2 rounded-2xl border border-slate-200 bg-white p-4 active:bg-slate-50"
    >
      <View className="flex-row items-start justify-between gap-2">
        <View
          className={`h-10 w-10 items-center justify-center rounded-xl ${toneBg[tone] ?? 'bg-slate-100'}`}
        >
          {icon}
        </View>
        <ArrowUpRight size={18} color="#94a3b8" />
      </View>
      <Text className="font-bold text-slate-950">{title}</Text>
      <Text className="text-sm text-slate-500">{detail}</Text>
    </Pressable>
  );
}

function Panel({
  title,
  description,
  actionLabel,
  onAction,
  children,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  children: React.ReactNode;
}) {
  return (
    <View className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <View className="flex-row items-center justify-between gap-3 border-b border-slate-100 p-4">
        <View className="min-w-0 flex-1">
          <Text className="text-lg font-bold text-slate-950">{title}</Text>
          <Text className="mt-1 text-sm text-slate-500">{description}</Text>
        </View>
        {actionLabel && onAction && (
          <Pressable accessibilityRole="button" hitSlop={8} onPress={onAction}>
            <Text className="text-sm font-semibold text-sky-700">{actionLabel}</Text>
          </Pressable>
        )}
      </View>
      <View className="gap-3 p-4">{children}</View>
    </View>
  );
}

function DeviceRow({ device, onPress }: { device: HomeOverviewDevice; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="gap-2 rounded-xl border border-slate-100 p-3 active:bg-slate-50"
    >
      <View className="flex-row items-start gap-3">
        <View
          className={`mt-1.5 h-2.5 w-2.5 rounded-full ${barTone[device.tone] ?? 'bg-slate-400'}`}
        />
        <View className="min-w-0 flex-1">
          <Text className="font-bold text-slate-950">{device.name}</Text>
          <Text className="mt-1 text-sm text-slate-500">
            {device.room} · {device.status}
          </Text>
        </View>
      </View>
      <View className="flex-row items-center gap-3">
        <View className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
          <View
            className={`h-2 rounded-full ${barTone[device.tone] ?? 'bg-slate-400'}`}
            style={{ width: `${Math.max(0, Math.min(100, device.health))}%` }}
          />
        </View>
        <Text className="w-10 text-right text-sm font-bold text-slate-700">{device.health}%</Text>
      </View>
    </Pressable>
  );
}

function BookingCard({ booking, onPress }: { booking: HomeOverviewBooking; onPress: () => void }) {
  const domainLabel =
    booking.domain === 'INSPECTION'
      ? 'Kiểm định'
      : booking.domain === 'CLEANING'
        ? 'Cleaning'
        : booking.domain === 'REPAIR'
          ? 'Repair'
          : 'Appliance';
  const statusText = statusLabels[booking.status] ?? booking.status;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 active:bg-sky-50"
    >
      <View className="flex-row items-start justify-between gap-3">
        <View className="min-w-0 flex-1">
          <Text className="text-xs font-bold uppercase tracking-wide text-slate-400">
            {booking.code}
          </Text>
          <Text className="mt-1 font-bold text-slate-950">{booking.serviceTitle}</Text>
        </View>
        <View className="rounded-full bg-white px-2.5 py-1">
          <Text className="text-xs font-bold text-slate-600">{domainLabel}</Text>
        </View>
      </View>
      <View className="flex-row items-center justify-between gap-3">
        <Text className="text-sm font-semibold text-slate-600">
          {formatDateTime(booking.scheduledStart)}
        </Text>
        <Text className="text-sm font-bold text-sky-700">{statusText}</Text>
      </View>
    </Pressable>
  );
}

// Lịch cần theo dõi nhất đứng trước: thợ đang tới, đã đến, đang làm, rồi mới tới lịch vừa có thợ.
const trackedStatuses: HomeOverviewBooking['status'][] = [
  'EN_ROUTE',
  'ARRIVED',
  'IN_PROGRESS',
  'ASSIGNED',
];

/** Lịch đang có thợ. Thợ đang di chuyển thì mở thẳng bản đồ, còn lại mở chi tiết lịch. */
function TrackingCard({ bookings }: { bookings: HomeOverviewBooking[] }) {
  const booking = trackedStatuses
    .map((status) => bookings.find((item) => item.status === status))
    .find((item) => item !== undefined);
  const moving = booking?.status === 'EN_ROUTE';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        booking
          ? router.push({
              pathname: moving ? '/customer/tracking' : '/customer/schedule',
              params: { bookingId: booking.id },
            })
          : router.push('/customer/schedule')
      }
      className="w-full flex-row items-center gap-3 rounded-xl bg-sky-50 p-4 active:bg-sky-100"
    >
      <View className="h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white">
        {moving ? <MapPin size={20} color="#0369a1" /> : <UserRound size={20} color="#0369a1" />}
      </View>
      <View className="min-w-0 flex-1">
        <Text className="font-bold text-slate-950">
          {booking ? statusLabels[booking.status] : 'Chưa phân công kỹ thuật viên'}
        </Text>
        <Text className="mt-1 text-sm text-slate-600">
          {booking
            ? `${booking.serviceTitle} · ${formatDateTime(booking.scheduledStart)}${moving ? ' · Xem bản đồ' : ''}`
            : 'Chưa có cập nhật điều phối'}
        </Text>
      </View>
      <ChevronRight size={19} color="#0369a1" />
    </Pressable>
  );
}

function AlertItem({ alert, onPress }: { alert: HomeOverviewAlert; onPress: () => void }) {
  // Đợt 1, B5: "Cao" màu đỏ, "Trung bình" màu vàng (kèm chữ, không chỉ dựa vào màu).
  const high = alert.level === 'high';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className={`w-full gap-2 rounded-xl border p-4 ${
        high
          ? 'border-rose-100 bg-rose-50 active:bg-rose-100'
          : 'border-amber-100 bg-amber-50 active:bg-amber-100'
      }`}
    >
      <View className="flex-row items-start gap-3">
        <View className="mt-0.5 h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white">
          <AlertTriangle size={18} color={high ? '#e11d48' : '#b45309'} />
        </View>
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-start justify-between gap-3">
            <Text className={`flex-1 font-bold ${high ? 'text-rose-900' : 'text-amber-900'}`}>
              {alert.title}
            </Text>
            <View className="shrink-0 rounded-full bg-white px-2.5 py-1">
              <Text className={`text-xs font-bold ${high ? 'text-rose-700' : 'text-amber-700'}`}>
                {high ? 'Cao' : 'Trung bình'}
              </Text>
            </View>
          </View>
          <Text className={`text-sm ${high ? 'text-rose-700' : 'text-amber-800'}`}>
            {alert.description}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

function PaymentItem({ payment, onPress }: { payment: HomeOverviewPayment; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="flex-row items-center justify-between gap-3 rounded-xl border border-slate-100 p-3 active:bg-slate-50"
    >
      <View className="min-w-0 flex-1">
        <Text className="font-bold text-slate-950">{payment.serviceTitle}</Text>
        <Text className="mt-1 text-xs text-slate-500">
          {payment.method === 'CASH' ? 'Tiền mặt' : 'Chuyển khoản'} ·{' '}
          {payment.paidAt ? formatDateTime(payment.paidAt) : formatDateTime(payment.createdAt)}
        </Text>
      </View>
      <View className="items-end gap-1">
        <Text className="font-bold text-slate-950">{formatCurrency(payment.amount)}</Text>
        <Text className="text-xs font-semibold text-sky-700">
          {paymentStatusLabels[payment.status] ?? payment.status}
        </Text>
      </View>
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
  const [overview, setOverview] = useState<CustomerHomeOverview | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [data, setData] = useState<RecommendationResponse | null>(null);
  const [coords, setCoords] = useState<Coords | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);

  // HC-98: số liệu tài khoản luôn đọc lại mỗi lần màn được focus để cập nhật ngay sau khi đặt lịch mới.
  const loadOverview = useCallback(async () => {
    try {
      setOverview(await api<CustomerHomeOverview>('/home/overview'));
      setOverviewError(null);
    } catch (cause) {
      setOverviewError(errorMessage(cause, 'Không thể tải tổng quan. Vui lòng thử lại.'));
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  // "Gợi ý cho bạn" gọi thẳng API gợi ý (HC-43), độc lập với API tổng quan.
  const load = useCallback(async () => {
    setError(null);
    try {
      const query = coords ? `?lat=${coords.lat}&lng=${coords.lng}&limit=5` : '?limit=5';
      setData(await api<RecommendationResponse>(`/recommendations${query}`));
    } catch (cause) {
      setError(errorMessage(cause, 'Không thể tải gợi ý. Vui lòng thử lại.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [coords]);

  const refreshAll = useCallback(() => {
    void loadOverview();
    void load();
  }, [loadOverview, load]);

  useFocusEffect(
    useCallback(() => {
      refreshAll();
    }, [refreshAll]),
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
  const stats = overview?.stats;
  const hasOverview = stats && overview;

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
              refreshAll();
            }}
          />
        }
      >
        <View className="overflow-hidden rounded-3xl bg-slate-950 p-5 text-white">
          <View className="flex-row items-center justify-between gap-3">
            <View className="flex-row items-center gap-2 rounded-full bg-white/10 px-3 py-1">
              <Activity size={16} color="#bae6fd" />
              <Text className="text-sm font-semibold text-sky-100">Tổng quan HomeCare</Text>
            </View>
            <NotificationBell />
          </View>
          <Text
            accessibilityRole="header"
            className="mt-5 text-3xl font-bold leading-tight text-white"
          >
            {hasOverview
              ? `${stats.devices} thiết bị đang được quản lý, ${stats.alerts} cảnh báo cần chú ý.`
              : `Xin chào ${firstName}, ngôi nhà hôm nay thế nào?`}
          </Text>
          <Text className="mt-3 text-sm leading-6 text-slate-300">
            Điều phối nhanh Cleaning, Repair, Appliance, Booking, Tracking và Payment ngay từ tổng
            quan.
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

        {overviewError && (
          <View
            accessibilityRole="alert"
            className="flex-row items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4"
          >
            <Text className="flex-1 text-sm font-semibold text-rose-800">{overviewError}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setOverviewLoading(true);
                void loadOverview();
              }}
            >
              <Text className="text-sm font-bold text-rose-800">Thử lại</Text>
            </Pressable>
          </View>
        )}

        {overviewLoading && !overview ? (
          <View className="items-center gap-2 rounded-2xl border border-slate-200 bg-white p-5">
            <ActivityIndicator accessibilityLabel="Đang tải tổng quan" />
            <Text className="text-sm text-slate-500">Đang tải tổng quan…</Text>
          </View>
        ) : hasOverview ? (
          <>
            <View className="flex-row flex-wrap gap-3">
              <StatCard
                icon={<PackageCheck size={20} color="#0369a1" />}
                label="Thiết bị"
                value={stats.devices}
                detail={`${stats.devicesNeedingAttention} cần kiểm tra`}
                tone="sky"
              />
              <StatCard
                icon={<CalendarClock size={20} color="#4338ca" />}
                label="Lịch hẹn"
                value={stats.upcomingBookings}
                detail={`${stats.upcomingBookings} chưa hoàn tất`}
                tone="indigo"
              />
              <StatCard
                icon={<AlertTriangle size={20} color="#be123c" />}
                label="Cảnh báo"
                value={stats.alerts}
                detail="Từ dữ liệu tài khoản"
                tone="rose"
              />
              <StatCard
                icon={<WalletCards size={20} color="#047857" />}
                label="Thanh toán"
                value={stats.recentPayments}
                detail="Giao dịch từ backend"
                tone="emerald"
              />
            </View>

            <View className="flex-row flex-wrap gap-3">
              <ActionCard
                icon={<Sparkles size={20} color="#047857" />}
                title="Đặt vệ sinh"
                detail="Cleaning"
                tone="emerald"
                onPress={() => router.push('/customer/cleaning')}
              />
              <ActionCard
                icon={<Wrench size={20} color="#b45309" />}
                title="Sửa chữa"
                detail="Repair"
                tone="amber"
                onPress={() => router.push('/customer/repair')}
              />
              <ActionCard
                icon={<MapPin size={20} color="#0369a1" />}
                title="Theo dõi"
                detail="Tracking"
                tone="sky"
                onPress={() => router.push('/customer/schedule')}
              />
              <ActionCard
                icon={<CreditCard size={20} color="#6d28d9" />}
                title="Thanh toán"
                detail="Payment"
                tone="violet"
                onPress={() => router.push('/customer/payment')}
              />
              {/* Spec đồ cũ mục 11: lối vào trang đồ cũ dùng thẻ lối tắt của Tổng quan. */}
              <ActionCard
                icon={<PackageCheck size={20} color="#4338ca" />}
                title="Đồ cũ"
                detail="Mua bán máy đã kiểm định"
                tone="indigo"
                onPress={() => router.push('/customer/resale')}
              />
            </View>

            <Panel
              title="Thiết bị trong nhà"
              description="Sức khỏe, phòng và trạng thái bảo trì"
              actionLabel="Xem tất cả"
              onAction={() => router.push('/devices')}
            >
              {overview.devices.length === 0 ? (
                <Text className="text-sm text-slate-500">Chưa có thiết bị nào.</Text>
              ) : (
                overview.devices.map((device) => (
                  <DeviceRow
                    key={device.id}
                    device={device}
                    onPress={() => router.push('/devices')}
                  />
                ))
              )}
            </Panel>

            <Panel
              title="Lịch dịch vụ sắp tới"
              description="Các ca đang chờ xử lý từ Booking"
              actionLabel="Xem tất cả"
              onAction={() => router.push('/customer/schedule')}
            >
              {overview.upcomingBookings.length === 0 ? (
                <Text className="text-sm text-slate-500">Chưa có lịch hẹn sắp tới.</Text>
              ) : (
                overview.upcomingBookings.map((booking) => (
                  <BookingCard
                    key={booking.id}
                    booking={booking}
                    onPress={() =>
                      router.push({
                        pathname: '/customer/schedule',
                        params: { bookingId: booking.id },
                      })
                    }
                  />
                ))
              )}
            </Panel>

            <Panel
              title="Theo dõi kỹ thuật viên"
              description="Trạng thái điều phối từ booking"
              actionLabel="Chi tiết"
              onAction={() => router.push('/customer/schedule')}
            >
              <TrackingCard bookings={overview.upcomingBookings} />
            </Panel>

            <Panel title="Cảnh báo thiết bị" description="Việc nên làm sớm">
              {overview.alerts.length === 0 ? (
                <Text className="text-sm text-slate-500">Không có cảnh báo nào.</Text>
              ) : (
                overview.alerts.map((alert) => (
                  <AlertItem key={alert.id} alert={alert} onPress={() => router.push('/devices')} />
                ))
              )}
            </Panel>

            <Panel
              title="Thanh toán gần đây"
              description="Đối soát dịch vụ đã ghi nhận"
              actionLabel="Xem tất cả"
              onAction={() => router.push('/customer/payment')}
            >
              {overview.recentPayments.length === 0 ? (
                <Text className="text-sm text-slate-500">Chưa có giao dịch nào.</Text>
              ) : (
                overview.recentPayments.map((payment) => (
                  <PaymentItem
                    key={payment.id}
                    payment={payment}
                    onPress={() => router.push('/customer/payment')}
                  />
                ))
              )}
            </Panel>
          </>
        ) : null}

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

        <View className="items-center gap-1 border-t border-slate-200 pt-4">
          <Text className="font-bold text-slate-700">HomeCare Super App</Text>
          <Text className="text-center text-xs leading-5 text-slate-500">
            Kết nối dịch vụ vệ sinh, sửa chữa, theo dõi kỹ thuật viên và thanh toán trong một hệ
            sinh thái.
          </Text>
          <Text className="text-xs font-semibold text-slate-500">
            © {new Date().getFullYear()} HomeCare · Hỗ trợ 24/7
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
