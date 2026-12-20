import { api, ApiError } from '@/lib/api-client';
import * as storage from 'expo-secure-store';
import { activeFailure, enqueueProgress, flushProgress, progressFailure } from './progress';

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.requireActual('node:crypto').randomUUID }));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn() }));
jest.mock('@/auth/auth-context', () => ({}), { virtual: true });
jest.mock('@/lib/location', () => ({ syncTracking: jest.fn() }), { virtual: true });
jest.mock(
  '@/lib/api-client',
  () => ({
    api: jest.fn(),
    ApiError: class extends Error {
      constructor(
        readonly status: number,
        readonly code: string,
        message: string,
      ) {
        super(message);
      }
    },
  }),
  { virtual: true },
);

const expectedScheduledStart = new Date().toISOString();
const bookingId = 'd478294a-639e-4b3b-8479-7fe1fff89398';
const disk = new Map<string, string>();
beforeEach(() => {
  jest.clearAllMocks();
  disk.clear();
  jest.mocked(storage.getItemAsync).mockImplementation(async (key) => disk.get(key) ?? null);
  jest.mocked(storage.setItemAsync).mockImplementation(async (key, value) => {
    disk.set(key, value);
  });
});

it('persists before sending and reuses the same key only for the signed-in owner', async () => {
  let persisted: string | undefined;
  jest
    .mocked(api)
    .mockImplementationOnce(async () => {
      persisted = disk.get('homecare.progress.a');
      throw new ApiError(0, 'INTERNAL', 'offline');
    })
    .mockResolvedValueOnce({ bookingId, status: 'EN_ROUTE', version: 1 });
  await enqueueProgress('a', bookingId, { expectedScheduledStart, to: 'EN_ROUTE' });
  await new Promise<void>((resolve) => setImmediate(resolve));
  await flushProgress('b');
  expect(persisted).toContain(bookingId);
  expect(api).toHaveBeenCalledTimes(1);
  await Promise.all([flushProgress('a'), flushProgress('a')]);
  expect(api).toHaveBeenCalledTimes(2);
  const first = jest.mocked(api).mock.calls[0]![1]!;
  expect(first.idempotencyKey).toBeTruthy();
  expect(api).toHaveBeenLastCalledWith(
    '/technician/jobs/' + bookingId + '/progress',
    expect.objectContaining({
      ownerId: 'a',
      body: { expectedScheduledStart, to: 'EN_ROUTE' },
      idempotencyKey: first.idempotencyKey,
    }),
  );
  expect(disk.get('homecare.progress.a')).toBe('[]');
});
it('stops retrying a rejected transition', async () => {
  jest.mocked(api).mockRejectedValueOnce(new ApiError(403, 'FORBIDDEN', 'denied'));
  await enqueueProgress('a', bookingId, { expectedScheduledStart, to: 'ARRIVED' });
  await new Promise<void>((resolve) => setImmediate(resolve));
  await flushProgress('b');
  await flushProgress('a');
  expect(api).toHaveBeenCalledTimes(1);
  expect(disk.get('homecare.progress.a')).toBe('[]');
});

// TEC-2: bị từ chối báo đến thì phải chỉ cách làm tiếp; các bước khác giữ lời báo của server.
it.each([
  ['ARRIVED', 'BOOKING_TRANSITION_FORBIDDEN', /bật vị trí.*100 m/],
  ['ARRIVED', 'BOOKING_VERSION_CONFLICT', /^Không thể đồng bộ công việc\. denied$/],
  ['EN_ROUTE', 'BOOKING_TRANSITION_FORBIDDEN', /^Không thể đồng bộ công việc\. denied$/],
] as const)('explains a rejected %s (%s)', async (to, code, message) => {
  const owner = `${to}-${code}`;
  jest.mocked(api).mockRejectedValueOnce(new ApiError(403, code, 'denied'));
  await enqueueProgress(owner, bookingId, { expectedScheduledStart, to });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(progressFailure(owner)).toMatchObject({ id: bookingId, to });
  expect(progressFailure(owner)?.message).toMatch(message);
});

// Dòng lỗi phải tự mất khi công việc đã qua bước đó, kể cả khi server tự báo đến hoặc đơn bị hủy.
it.each([
  ['EN_ROUTE', 'ASSIGNED', true],
  ['EN_ROUTE', 'COMPLETED', false],
  ['ARRIVED', 'EN_ROUTE', true],
  ['ARRIVED', 'ARRIVED', false],
  ['IN_PROGRESS', 'ARRIVED', true],
  ['IN_PROGRESS', 'CANCELLED', false],
] as const)('keeps a rejected %s while the job is %s: %s', (to, status, kept) => {
  const failure = { id: bookingId, message: 'denied', to };
  expect(activeFailure(failure, [{ id: bookingId, status }])).toBe(kept ? failure : undefined);
});
it('drops the failure of a job that left the list but keeps device errors', () => {
  expect(activeFailure({ id: bookingId, message: 'denied', to: 'EN_ROUTE' }, [])).toBeUndefined();
  const device = { id: '', message: 'disk' };
  expect(activeFailure(device, [])).toBe(device);
});

it('saves a second job during a slow send and skips a transient failure on retry', async () => {
  let release!: () => void;
  const slow = new Promise<void>((resolve) => {
    release = resolve;
  });
  const second = 'd478294a-639e-4b3b-8479-7fe1fff89399';
  jest
    .mocked(api)
    .mockImplementationOnce(async () => {
      await slow;
      throw new ApiError(503, 'INTERNAL', 'retry');
    })
    .mockRejectedValueOnce(new ApiError(503, 'INTERNAL', 'retry'))
    .mockResolvedValueOnce({ bookingId: second, status: 'EN_ROUTE', version: 1 });
  await enqueueProgress('c', bookingId, { expectedScheduledStart, to: 'EN_ROUTE' });
  await enqueueProgress('c', second, { expectedScheduledStart, to: 'EN_ROUTE' });
  expect(disk.get('homecare.progress.c')).toContain(second);
  release();
  await new Promise<void>((resolve) => setImmediate(resolve));
  await flushProgress('c');
  expect(disk.get('homecare.progress.c')).toContain(bookingId);
  expect(disk.get('homecare.progress.c')).not.toContain(second);
});
