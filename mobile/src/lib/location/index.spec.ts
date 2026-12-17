/// <reference types="jest" />
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { api } from '../api-client';
import { intervalMs, setTrackingSession, syncTracking } from './index';

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppState: { currentState: 'active' },
}));
jest.mock('../api-client', () => ({ api: jest.fn(), ApiError: class extends Error {} }));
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
  distanceM: null,
  offerExpiresAt: null,
  customer: { fullName: null, ward: null, district: null, address: null },
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(Location.hasStartedLocationUpdatesAsync).mockResolvedValue(false);
});

it('stops on a confirmed report without another network request', async () => {
  jest.mocked(api).mockResolvedValueOnce([]).mockResolvedValueOnce([job]);
  await setTrackingSession(true);
  jest.mocked(Location.hasStartedLocationUpdatesAsync).mockResolvedValue(true);
  jest.mocked(api).mockClear();
  await syncTracking({ bookingId: job.id, status: 'WORK_DONE' });
  expect(api).not.toHaveBeenCalled();
  expect(Location.stopLocationUpdatesAsync).toHaveBeenCalled();
});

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
