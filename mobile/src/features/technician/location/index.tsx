/**
 * Màn hình HC-92 hiển thị trạng thái GPS và điểm hẹn của thợ.
 * Expo Router mở màn này từ tab Vị trí.
 */
import type { TechnicianJob } from '@homecare/shared';
import { Link, useFocusEffect } from 'expo-router';
import { MapPin, Navigation } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  activeTrackingJob,
  firstTrackingJob,
  getSnapshot,
  readLocationDeviceStatus,
  retryTracking,
  subscribe,
} from '@/lib/location';
import { selectLocationStatus } from './status';

const android = Platform.OS === 'android';
type Device = Awaited<ReturnType<typeof readLocationDeviceStatus>>;
type LastSent = NonNullable<ReturnType<typeof getSnapshot>['lastSent']>;

const statusCopy = {
  unsupported: [
    'Chỉ gửi vị trí trên app Android',
    'Hãy mở HomeCare trên điện thoại Android để gửi vị trí.',
  ],
  gpsOff: ['GPS đang tắt', 'Bật dịch vụ vị trí trên thiết bị để HomeCare nhận tín hiệu GPS.'],
  foregroundDenied: ['Thiếu quyền vị trí', 'Cho phép HomeCare dùng vị trí khi bạn mở app.'],
  backgroundDenied: [
    'Thiếu quyền “Luôn cho phép”',
    'Chọn “Luôn cho phép” để HomeCare gửi vị trí khi bạn khóa màn hình.',
  ],
  noJob: [
    'Không có công việc cần gửi',
    'Vị trí tự gửi khi bạn bấm Đang di chuyển hoặc Bắt đầu thực hiện.',
  ],
  networkError: ['Lỗi kết nối', 'Lần gửi vị trí gần nhất gặp lỗi mạng, hãy kiểm tra kết nối.'],
  sending: ['Đang gửi vị trí', 'HomeCare đã nhận vị trí cho công việc hiện tại.'],
  waiting: ['Đang chờ tín hiệu', 'HomeCare đang chờ nhận vị trí cho công việc hiện tại.'],
} as const;

async function getAppointment(signal: AbortSignal) {
  const active = await activeTrackingJob(signal);
  if (active) return { active, job: active };
  // Giữ điểm hẹn khi thợ đã đến nơi. API xếp lịch đã nhận theo giờ hẹn tăng dần.
  const job =
    (await firstTrackingJob('ARRIVED', signal)) ?? (await firstTrackingJob('ASSIGNED', signal));
  return { active: null, job };
}

function CardButton({
  label,
  onPress,
  busy = false,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: busy }}
      disabled={busy}
      onPress={onPress}
      className="self-start rounded-2xl bg-sky-50 px-4 py-3"
    >
      <Text className="font-bold text-sky-800">{busy ? 'Đang thử lại…' : label}</Text>
    </Pressable>
  );
}

function LastUpdate({ sent }: { sent: LastSent }) {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    // Cảnh báo tự xuất hiện sau hai phút, kể cả khi không có lần gửi mới để cập nhật màn hình.
    const timer = setTimeout(() => setStale(true), Math.max(0, sent.at + 120001 - Date.now()));
    return () => clearTimeout(timer);
  }, [sent.at]);

  return (
    <View className="gap-1 rounded-2xl bg-white/10 p-4">
      <Text className="font-bold text-white">
        Cập nhật lúc {new Date(sent.at).toLocaleTimeString('vi-VN')}
      </Text>
      <Text className="text-slate-300">
        {sent.accuracy === null
          ? 'Chưa có số đo sai số'
          : `Sai số ± ${Math.round(sent.accuracy)} m`}
      </Text>
      {stale && <Text className="text-amber-300">Dữ liệu đã cũ hơn 2 phút.</Text>}
      {sent.accuracy !== null && sent.accuracy > 100 && (
        <Text className="text-amber-300">
          Sai số trên 100 m nên hệ thống chưa thể tự báo đã đến. Tới nơi thì bạn tự bấm trong công
          việc.
        </Text>
      )}
      {sent.mocked && (
        <Text className="text-amber-300">Thiết bị đánh dấu vị trí này là giả lập.</Text>
      )}
    </View>
  );
}

function Appointment({
  job,
  onDirections,
}: {
  job: TechnicianJob;
  onDirections: (address: string) => void;
}) {
  const address = job.customer.address;
  const destination = [address?.line1, address?.ward, address?.district, address?.city]
    .filter(Boolean)
    .join(', ');
  return (
    <View className="gap-2">
      <Text className="text-sm font-bold text-sky-700">{job.code}</Text>
      <Text className="text-lg font-bold text-slate-950">{job.serviceName}</Text>
      <Text className="text-slate-600">{new Date(job.scheduledStart).toLocaleString('vi-VN')}</Text>
      <Text className="text-slate-600">
        {destination || 'Chưa có địa chỉ đầy đủ để chỉ đường.'}
      </Text>
      <View className="mt-2 flex-row flex-wrap items-center gap-3">
        <Link
          href={{ pathname: '/technician/jobs/[bookingId]', params: { bookingId: job.id } }}
          className="rounded-2xl bg-sky-600 px-4 py-3 font-bold text-white"
        >
          Xem công việc
        </Link>
        {!!address?.line1 && (
          <CardButton label="Chỉ đường" onPress={() => onDirections(destination)} />
        )}
      </View>
    </View>
  );
}

export default function TechnicianLocationScreen() {
  const tracking = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [device, setDevice] = useState<Device>();
  const [appointment, setAppointment] = useState<Awaited<ReturnType<typeof getAppointment>>>();
  const [loading, setLoading] = useState(true);
  const [deviceFailed, setDeviceFailed] = useState(false);
  const [appointmentFailed, setAppointmentFailed] = useState(false);
  const [actionError, setActionError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const request = useRef<AbortController | null>(null);
  const focused = useRef(false);

  const reload = useCallback(async () => {
    if (!focused.current) return;
    request.current?.abort();
    const activeRequest = new AbortController();
    request.current = activeRequest;
    setLoading(true);
    setActionError('');
    // Đọc độc lập để lỗi tải lịch không che trạng thái GPS hoặc quyền trên thiết bị.
    const [deviceResult, jobResult] = await Promise.allSettled([
      android ? readLocationDeviceStatus() : Promise.resolve(undefined),
      getAppointment(activeRequest.signal),
    ]);
    if (activeRequest.signal.aborted) return;
    setDevice(deviceResult.status === 'fulfilled' ? deviceResult.value : undefined);
    setAppointment(jobResult.status === 'fulfilled' ? jobResult.value : undefined);
    setDeviceFailed(deviceResult.status === 'rejected');
    setAppointmentFailed(jobResult.status === 'rejected');
    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void reload();
      let bookingId = getSnapshot().bookingId;
      // Tải lại điểm hẹn khi luồng GPS đổi hoặc dừng lịch, kể cả khi tab vẫn đang mở.
      const unsubscribe = subscribe(() => {
        const nextId = getSnapshot().bookingId;
        if (nextId === bookingId) return;
        bookingId = nextId;
        if (AppState.currentState === 'active') void reload();
      });
      const appState = AppState.addEventListener('change', (state) => {
        if (state === 'active') void reload();
      });
      return () => {
        focused.current = false;
        unsubscribe();
        appState.remove();
        request.current?.abort();
      };
    }, [reload]),
  );

  // Nếu API lỗi mạng, dùng lịch GPS đang theo dõi để vẫn báo được lỗi của lần gửi.
  const activeId = appointment ? appointment.active?.id : tracking.bookingId;
  const sent =
    tracking.bookingId === activeId && tracking.lastSent?.bookingId === activeId
      ? tracking.lastSent
      : null;
  const lastError = tracking.lastError?.bookingId === activeId ? tracking.lastError : null;
  const status =
    !android ||
    (device &&
      (!device.servicesEnabled ||
        !device.foreground.granted ||
        !device.background.granted ||
        appointment ||
        activeId))
      ? selectLocationStatus({
          android,
          servicesEnabled: device?.servicesEnabled ?? false,
          foregroundGranted: device?.foreground.granted ?? false,
          backgroundGranted: device?.background.granted ?? false,
          hasActiveJob: !!activeId,
          networkError: lastError?.kind === 'network',
          sent: !!sent && !lastError,
        })
      : undefined;

  async function retry(requestPermission: boolean) {
    setRetrying(true);
    try {
      await retryTracking(requestPermission);
      await reload();
    } finally {
      setRetrying(false);
    }
  }

  async function openExternal(open: () => Promise<unknown>, failure: string) {
    setActionError('');
    try {
      await open();
    } catch {
      setActionError(failure);
    }
  }

  const permission =
    status === 'foregroundDenied'
      ? device?.foreground
      : status === 'backgroundDenied'
        ? device?.background
        : undefined;
  const canAskAgain = permission?.canAskAgain;
  const showSettings = status === 'gpsOff' || canAskAgain === false;
  const showRetry = status === 'networkError' || (status === 'waiting' && !!lastError);
  const actionLabel = showSettings
    ? 'Mở cài đặt'
    : canAskAgain
      ? 'Cho phép vị trí'
      : showRetry
        ? 'Thử lại'
        : null;

  function fixLocation() {
    if (showSettings) {
      return openExternal(
        () =>
          status === 'gpsOff'
            ? Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS')
            : Linking.openSettings(),
        'Không mở được Cài đặt trên thiết bị.',
      );
    }
    return retry(!!canAskAgain);
  }

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-slate-50">
      <ScrollView contentContainerClassName="mx-auto w-full max-w-2xl gap-5 px-5 py-6">
        <View className="flex-row items-center gap-2">
          <Navigation size={20} color="#0284c7" />
          <Text accessibilityRole="header" className="text-2xl font-bold text-slate-950">
            Theo dõi vị trí
          </Text>
        </View>
        <View className="gap-3 rounded-3xl bg-slate-950 p-5">
          <Text className="text-sm text-slate-300">Chia sẻ vị trí realtime</Text>
          {status && (
            <>
              <Text accessibilityLiveRegion="polite" className="text-2xl font-bold text-white">
                {statusCopy[status][0]}
              </Text>
              <Text className="text-slate-300">
                {status === 'waiting' && lastError
                  ? lastError.kind === 'clock'
                    ? 'Giờ trên điện thoại đang sai nên vị trí chưa gửi được. Hãy bật tự động đặt ngày giờ trong Cài đặt.'
                    : 'Lần gửi vị trí gần nhất chưa thành công.'
                  : statusCopy[status][1]}
              </Text>
              {status === 'sending' && sent && <LastUpdate key={sent.at} sent={sent} />}
              {status === 'waiting' && !tracking.lastSent && (
                <Text className="text-slate-300">Chưa gửi lần nào kể từ khi mở app</Text>
              )}
              {actionLabel && (
                <CardButton
                  label={actionLabel}
                  busy={retrying}
                  onPress={() => void fixLocation()}
                />
              )}
            </>
          )}
          {!status && loading && (
            <ActivityIndicator color="#7dd3fc" accessibilityLabel="Đang tải trạng thái vị trí" />
          )}
          {!status && !loading && (
            <Text className="text-slate-300">
              {deviceFailed
                ? 'Không đọc được trạng thái GPS.'
                : 'Chưa kiểm tra được công việc cần gửi vị trí.'}
            </Text>
          )}
          {!status && !loading && deviceFailed && (
            <CardButton label="Thử lại" onPress={() => void reload()} />
          )}
        </View>
        <View className="gap-3 rounded-3xl border border-slate-200 bg-white p-5">
          <View className="flex-row items-center gap-2">
            <MapPin size={20} color="#0284c7" />
            <Text accessibilityRole="header" className="text-lg font-bold text-slate-950">
              Điểm hẹn hiện tại
            </Text>
          </View>
          {loading ? (
            <ActivityIndicator color="#0284c7" accessibilityLabel="Đang tải điểm hẹn" />
          ) : appointmentFailed ? (
            <>
              <Text className="text-rose-800">Không tải được điểm hẹn.</Text>
              <CardButton label="Thử lại" onPress={() => void reload()} />
            </>
          ) : appointment?.job ? (
            <Appointment
              job={appointment.job}
              onDirections={(address) =>
                void openExternal(
                  () =>
                    Linking.openURL(
                      `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`,
                    ),
                  'Không mở được Google Maps.',
                )
              }
            />
          ) : (
            <Text className="text-slate-600">Chưa có điểm hẹn</Text>
          )}
        </View>
        {!!actionError && (
          <Text accessibilityLiveRegion="polite" className="text-rose-800">
            {actionError}
          </Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
