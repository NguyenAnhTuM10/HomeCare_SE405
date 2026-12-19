import { technicianJobLocationSchema, technicianJobSchema } from '@homecare/shared';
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

export function intervalMs(speed: number | null, battery: number) {
  if (battery >= 0 && battery <= 0.2) return 60000;
  if (speed == null || speed < 0) return 15000;
  return speed >= 5 ? 6000 : speed >= 1 ? 15000 : 30000;
}

async function stop() {
  current = undefined;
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

async function activeJob() {
  for (const status of ['EN_ROUTE', 'IN_PROGRESS']) {
    const [job] = technicianJobSchema
      .array()
      .parse(await api<unknown>(`/technician/jobs?status=${status}&limit=1`));
    if (job?.status === status) return job.id;
  }
}

async function deliver(fix: Location.LocationObject) {
  if (!enabled || Date.now() - fix.timestamp > 120000 || fix.timestamp > Date.now()) return;
  const { latitude, longitude, accuracy, speed } = fix.coords;
  const level = await Battery.getBatteryLevelAsync().catch(() => -1);
  if (Date.now() - lastSent < intervalMs(speed, level)) return;
  // Recheck assignment before disclosing GPS, including after remote cancellation.
  const id = await activeJob();
  if (!id || !enabled) return stop();
  if (current && id !== current) {
    current = id;
    return;
  }
  current = id;
  const body = technicianJobLocationSchema.parse({
    lat: latitude,
    lng: longitude,
    accuracy: accuracy && accuracy > 0 ? accuracy : null,
    recordedAt: new Date(fix.timestamp).toISOString(),
    mocked: fix.mocked ?? false,
  });
  await api(`/technician/jobs/${id}/location`, { method: 'POST', body });
  lastSent = Date.now();
}

if (Platform.OS === 'android') {
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(task, ({ data, error }) => {
    const latest = data?.locations?.at(-1);
    if (!error && latest) return enqueue(() => deliver(latest));
    return Promise.resolve();
  });
}

let asked = false;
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
    const id = change?.bookingId ?? (await activeJob());
    if (!id || !enabled) return stop();
    if (current !== id) lastSent = 0;
    current = id;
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
    asked = false;
    return enqueue(stop);
  }
  return syncTracking();
}
