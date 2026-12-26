/// <reference types="jest" />
// HC-118: dữ liệu công việc có cờ ca làm lại và theo dõi dừng khi báo cáo trả COMPLETED.
import type { TechnicianJob } from '@homecare/shared';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { api, ApiError } from '../api-client';
import { getSnapshot, intervalMs, setTrackingSession, subscribe, syncTracking } from './index';

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppState: { currentState: 'active' },
}));
jest.mock('../api-client', () => ({
  api: jest.fn(),
  ApiError: class extends Error {
    constructor(
      readonly status: number,
      readonly code?: string,
    ) {
      super();
    }
  },
}));
jest.mock('expo-task-manager', () => ({
  defineTask: jest.fn(),
  isAvailableAsync: async () => true,
}));
jest.mock('expo-battery', () => ({ getBatteryLevelAsync: async () => 0.7 }));
jest.mock('expo-location', () => ({
  Accuracy: { High: 4 },
  getBackgroundPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }),
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ granted: false }),
  hasStartedLocationUpdatesAsync: jest.fn(),
  startLocationUpdatesAsync: jest.fn(),
  stopLocationUpdatesAsync: jest.fn(),
}));

const job = {
  id: '01936b2f-0000-7000-8000-000000000002',
  code: 'HC',
  status: 'IN_PROGRESS',
  scheduledStart: new Date().toISOString(),
  scheduledEnd: new Date().toISOString(),
  serviceName: 'Test',
  // Spec resale mục 9: job trả thêm nhóm dịch vụ để app mở đúng màn.
  serviceDomain: 'CLEANING',
  warrantyRedo: false,
  distanceM: null,
  offerExpiresAt: null,
  customer: { fullName: null, ward: null, district: null, address: null },
} satisfies TechnicianJob;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(Location.hasStartedLocationUpdatesAsync).mockResolvedValue(false);
});

// HC-118: cả hai trạng thái báo cáo thành công đều dừng định vị ngay.
it.each(['WORK_DONE', 'COMPLETED'])(
  'stops on report status %s without another request',
  async (status) => {
    jest.mocked(api).mockResolvedValueOnce([]).mockResolvedValueOnce([job]);
    await setTrackingSession(true);
    jest.mocked(Location.hasStartedLocationUpdatesAsync).mockResolvedValue(true);
    jest.mocked(api).mockClear();
    await syncTracking({ bookingId: job.id, status });
    expect(api).not.toHaveBeenCalled();
    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalled();
  },
);

it('never starts when location permission is denied', async () => {
  jest.mocked(Location.getBackgroundPermissionsAsync).mockResolvedValueOnce({
    granted: false,
  } as Location.LocationPermissionResponse);
  jest.mocked(api).mockResolvedValueOnce([]).mockResolvedValueOnce([job]);
  await setTrackingSession(true);
  expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalled();
  expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
  await setTrackingSession(false);
});
const invoke = jest.mocked(TaskManager.defineTask).mock.calls[0][1];
const fix = () =>
  invoke({
    data: {
      locations: [
        {
          timestamp: Date.now(),
          mocked: true,
          coords: { latitude: 10, longitude: 106, speed: 6, accuracy: 8 },
        },
      ],
    },
  } as Parameters<typeof invoke>[0]);

it('slows down at rest and on low battery, tolerates unknown readings', () => {
  expect([6, 2, 0, null].map((speed) => intervalMs(speed, -1))).toEqual([
    6000, 15000, 30000, 15000,
  ]);
  expect(intervalMs(8, 0.2)).toBe(60000);
});

it('tracks work, forwards mocked, throttles and stops on remote completion', async () => {
  jest.useFakeTimers();
  try {
    const request = jest.mocked(api);
    request.mockResolvedValueOnce([]).mockResolvedValueOnce([job]);
    await setTrackingSession(true);
    expect(Location.startLocationUpdatesAsync).toHaveBeenCalled();
    jest.mocked(Location.hasStartedLocationUpdatesAsync).mockResolvedValue(true);
    request.mockResolvedValueOnce([]).mockResolvedValueOnce([job]).mockResolvedValueOnce({});
    await fix();
    await fix();
    expect(request).toHaveBeenCalledTimes(5);
    expect(request).toHaveBeenLastCalledWith(`/technician/jobs/${job.id}/location`, {
      method: 'POST',
      body: { lat: 10, lng: 106, accuracy: 8, mocked: true, recordedAt: new Date().toISOString() },
    });
    jest.advanceTimersByTime(6000);
    request.mockResolvedValue([]);
    await fix();
    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(7);
    await setTrackingSession(false);
    await fix();
    expect(request).toHaveBeenCalledTimes(7);
  } finally {
    jest.useRealTimers();
  }
});

it('publishes send info, preserves the last success after a network error and clears on sign-out', async () => {
  jest.useFakeTimers();
  const listener = jest.fn();
  const unsubscribe = subscribe(listener);
  try {
    const request = jest.mocked(api);
    request.mockResolvedValueOnce([]).mockResolvedValueOnce([job]);
    await setTrackingSession(true);
    expect(getSnapshot().bookingId).toBe(job.id);

    // Chỉ dữ liệu của lần gửi thành công được công bố vì màn hình không cần tọa độ.
    request.mockResolvedValueOnce([]).mockResolvedValueOnce([job]).mockResolvedValueOnce({});
    await fix();
    expect(getSnapshot()).toEqual({
      bookingId: job.id,
      lastSent: { bookingId: job.id, at: Date.now(), accuracy: 8, mocked: true },
      lastError: null,
    });
    expect(listener).toHaveBeenCalledTimes(2);
    const previous = getSnapshot().lastSent;

    jest.advanceTimersByTime(6000);
    request
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([job])
      .mockRejectedValueOnce(new ApiError(0, 'INTERNAL', 'Không thể kết nối máy chủ.'));
    await fix();
    expect(getSnapshot().lastError).toEqual({ bookingId: job.id, kind: 'network' });
    expect(getSnapshot().lastSent).toBe(previous);

    jest.advanceTimersByTime(6000);
    request
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([job])
      .mockRejectedValueOnce(new ApiError(400, 'LOCATION_TIME_INVALID', 'Giờ sai'));
    await fix();
    expect(getSnapshot().lastError).toEqual({ bookingId: job.id, kind: 'clock' });

    await setTrackingSession(false);
    expect(getSnapshot()).toEqual({ bookingId: null, lastSent: null, lastError: null });
  } finally {
    unsubscribe();
    jest.useRealTimers();
  }
});
