import {
  technicianJobLocationSchema,
  technicianJobSchema,
  type TechnicianBookingStatus,
} from '@homecare/shared';
import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Alert, AppState, Platform } from 'react-native';
import { api, ApiError } from '../api-client';

const task = 'homecare.technician.location';
let enabled = true; // A headless launch has no mounted auth provider.
let lastSent = 0;
let current: string | undefined;
let pending = Promise.resolve();
let session = 0;

type TrackingSnapshot = Readonly<{
  bookingId: string | null;
  lastSent: Readonly<{
    bookingId: string;
    at: number;
    accuracy: number | null;
    mocked: boolean;
  }> | null;
  lastError: Readonly<{ bookingId: string; kind: 'network' | 'clock' | 'other' }> | null;
}>;

const emptySnapshot: TrackingSnapshot = { bookingId: null, lastSent: null, lastError: null };
let snapshot = emptySnapshot;
const listeners = new Set<() => void>();

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSnapshot() {
  return snapshot;
}

// Chỉ giữ trạng thái trong tiến trình hiện tại vì tác vụ Android có thể chạy riêng khỏi màn hình.
function publish(next: TrackingSnapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

function setCurrent(id: string | undefined) {
  current = id;
  if (snapshot.bookingId !== (id ?? null)) publish({ ...snapshot, bookingId: id ?? null });
}

export function intervalMs(speed: number | null, battery: number) {
  if (battery >= 0 && battery <= 0.2) return 60000;
  if (speed == null || speed < 0) return 15000;
  return speed >= 5 ? 6000 : speed >= 1 ? 15000 : 30000;
}

async function stop() {
  setCurrent(undefined);
  lastSent = 0;
  if (await Location.hasStartedLocationUpdatesAsync(task))
    await Location.stopLocationUpdatesAsync(task);
}

// Serialize native registration, status changes and batched deliveries.
function enqueue(work: () => Promise<void>) {
  pending = pending.then(work).catch(async (error) => {
    if (error instanceof ApiError && [401, 403, 404, 409].includes(error.status))
      await stop().catch(() => undefined);
    // A transient failure drops this fix. Never queue coordinates for replay.
  });
  return pending;
}

export async function firstTrackingJob(status: TechnicianBookingStatus, signal?: AbortSignal) {
  const path = `/technician/jobs?status=${status}&limit=1`;
  const [job] = technicianJobSchema
    .array()
    .parse(await (signal ? api(path, { signal }) : api(path)));
  return job?.status === status ? job : undefined;
}

// Dùng cùng thứ tự cho GPS và tab Vị trí để hai nơi cùng chọn một lịch.
export async function activeTrackingJob(signal?: AbortSignal) {
  for (const status of ['EN_ROUTE', 'IN_PROGRESS'] as const) {
    const job = await firstTrackingJob(status, signal);
    if (job) return job;
  }
}

async function deliver(fix: Location.LocationObject) {
  // Giờ đo có thể lấy từ vệ tinh nên nhanh hơn đồng hồ điện thoại; server quyết định lệch bao nhiêu là quá.
  if (!enabled || Date.now() - fix.timestamp > 120000) return;
  const { latitude, longitude, accuracy, speed } = fix.coords;
  const level = await Battery.getBatteryLevelAsync().catch(() => -1);
  if (Date.now() - lastSent < intervalMs(speed, level)) return;
  // Recheck assignment before disclosing GPS, including after remote cancellation.
  const attemptSession = session;
  let id: string | undefined;
  try {
    id = (await activeTrackingJob())?.id;
    if (!id || !enabled) return stop();
    if (current && id !== current) {
      setCurrent(id);
      return;
    }
    setCurrent(id);
    const body = technicianJobLocationSchema.parse({
      lat: latitude,
      lng: longitude,
      accuracy: accuracy && accuracy > 0 ? accuracy : null,
      recordedAt: new Date(fix.timestamp).toISOString(),
      mocked: fix.mocked ?? false,
    });
    await api(`/technician/jobs/${id}/location`, { method: 'POST', body });
    lastSent = Date.now();
    // Phản hồi đến sau đăng xuất không được khôi phục trạng thái của phiên cũ.
    if (enabled && session === attemptSession) {
      publish({
        ...snapshot,
        lastSent: {
          bookingId: id,
          at: lastSent,
          accuracy: body.accuracy,
          mocked: body.mocked ?? false,
        },
        lastError: null,
      });
    }
  } catch (error) {
    const bookingId = id ?? current;
    if (bookingId && enabled && session === attemptSession) {
      const failure = error instanceof ApiError ? error : undefined;
      const kind =
        failure?.status === 0
          ? 'network'
          : failure?.code === 'LOCATION_TIME_INVALID'
            ? 'clock'
            : 'other';
      publish({ ...snapshot, lastError: { bookingId, kind } });
    }
    throw error;
  }
}

if (Platform.OS === 'android') {
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(task, ({ data, error }) => {
    const latest = data?.locations?.at(-1);
    if (!error && latest) return enqueue(() => deliver(latest));
    return Promise.resolve();
  });
}

let asked = false;

export async function readLocationDeviceStatus() {
  const [servicesEnabled, foreground, background] = await Promise.all([
    Location.hasServicesEnabledAsync(),
    Location.getForegroundPermissionsAsync(),
    Location.getBackgroundPermissionsAsync(),
  ]);
  return { servicesEnabled, foreground, background };
}

export async function retryTracking(requestPermission = false) {
  if (Platform.OS !== 'android' || !enabled) return;
  const retrySession = session;
  if (requestPermission) {
    // Chỉ thao tác chủ động mới bỏ chặn nhắc quyền, dùng lại luồng đồng ý hiện có.
    await enqueue(async () => {
      if (!enabled || session !== retrySession || AppState.currentState !== 'active') return;
      asked = false;
      await permissions();
    });
  }
  if (session === retrySession) await syncTracking();
}

async function permissions() {
  if ((await Location.getBackgroundPermissionsAsync()).granted) return true;
  if (asked) return false;
  asked = true;
  if (!(await Location.requestForegroundPermissionsAsync()).granted) return false;
  const consent = await new Promise<boolean>((resolve) =>
    Alert.alert(
      'Chia sẻ vị trí với khách',
      'Khi đang đến hoặc đang làm việc, HomeCare gửi vị trí cho khách kể cả khi khóa màn hình. Chọn “Luôn cho phép” trong cài đặt để bật tính năng này.',
      [
        { text: 'Để sau', onPress: () => resolve(false) },
        { text: 'Tiếp tục', onPress: () => resolve(true) },
      ],
    ),
  );
  return consent && enabled && (await Location.requestBackgroundPermissionsAsync()).granted;
}

export function syncTracking(change?: { bookingId: string; status: string }) {
  if (Platform.OS !== 'android' || !enabled) return;
  return enqueue(async () => {
    if (!enabled || !(await TaskManager.isAvailableAsync())) return;
    if (change && change.status !== 'EN_ROUTE' && change.status !== 'IN_PROGRESS') {
      if (!current || current === change.bookingId) await stop();
      return;
    }
    const id = change?.bookingId ?? (await activeTrackingJob())?.id;
    if (!id || !enabled) return stop();
    if (current !== id) lastSent = 0;
    setCurrent(id);
    if (AppState.currentState !== 'active') return;
    if (!(await permissions()) || !enabled) return stop();
    if (AppState.currentState !== 'active' || (await Location.hasStartedLocationUpdatesAsync(task)))
      return;
    await Location.startLocationUpdatesAsync(task, {
      accuracy: Location.Accuracy.High,
      timeInterval: 6000,
      distanceInterval: 0,
      foregroundService: {
        notificationTitle: 'HomeCare đang chia sẻ vị trí',
        notificationBody: 'Khách có thể theo dõi vị trí của bạn trong công việc hiện tại.',
        killServiceOnDestroy: true,
      },
    });
  });
}

export function setTrackingSession(technician: boolean) {
  if (Platform.OS !== 'android') return;
  enabled = technician;
  if (!enabled) {
    session++;
    publish(emptySnapshot);
    asked = false;
    return enqueue(stop);
  }
  return syncTracking();
}
