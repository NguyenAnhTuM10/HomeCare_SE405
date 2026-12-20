import {
  pendingProgressSchema,
  technicianJobActionResponseSchema,
  type JobProgress,
  type PendingProgress,
  type TechnicianJob,
} from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { useAuth } from '@/auth/auth-context';
import { api, ApiError } from '@/lib/api-client';
import { syncTracking } from '@/lib/location';

type State = {
  jobs: string[];
  revision: number;
  failure?: { id: string; message: string; to?: JobProgress['to'] };
};
const empty: State = { jobs: [], revision: 0 };
const states = new Map<string, State>();
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
function publish(owner: string, state: State) {
  states.set(owner, state);
  listeners.forEach((fn) => fn());
}
export function useProgress(owner?: string) {
  return useSyncExternalStore(
    subscribe,
    () => (owner ? (states.get(owner) ?? empty) : empty),
    () => empty,
  );
}

// Trạng thái mà từ đó thợ bấm sang bước kế tiếp.
const stepFrom = { EN_ROUTE: 'ASSIGNED', ARRIVED: 'EN_ROUTE', IN_PROGRESS: 'ARRIVED' } as const;

/**
 * Lỗi của một bước chỉ còn ý nghĩa khi công việc vẫn đứng trước bước đó. Server có thể đã tự báo đến,
 * hoặc đơn đã bị hủy hay làm xong, khi đó giữ dòng lỗi cũ sẽ khiến thợ tưởng còn việc chưa xử lý.
 */
export function activeFailure(
  failure: State['failure'],
  jobs: readonly { id: string; status: TechnicianJob['status'] }[],
) {
  // Lỗi lưu trên thiết bị không gắn với công việc nào nên luôn hiện.
  if (!failure?.to) return failure;
  const job = jobs.find(({ id }) => id === failure.id);
  return job?.status === stepFrom[failure.to] ? failure : undefined;
}

/** Lỗi đồng bộ gần nhất của tài khoản, đọc được ngoài component (dùng trong test). */
export const progressFailure = (owner: string) => states.get(owner)?.failure;

// Serialize storage mutations, including the acknowledgement after a lost response.
let tail = Promise.resolve();
function serial(run: () => Promise<void>) {
  const result = tail.then(run);
  tail = result.catch(() => undefined);
  return result;
}
const web = Platform.OS === 'web';
const storageKey = (owner: string) => 'homecare.progress.' + owner;
async function read(owner: string) {
  const key = storageKey(owner);
  const value = web ? localStorage.getItem(key) : await SecureStore.getItemAsync(key);
  return pendingProgressSchema.array().parse(JSON.parse(value ?? '[]'));
}
async function save(owner: string, items: PendingProgress[], state: State) {
  const key = storageKey(owner);
  const value = JSON.stringify(items);
  if (web) localStorage.setItem(key, value);
  else await SecureStore.setItemAsync(key, value);
  publish(owner, { ...state, jobs: items.map((item) => item.bookingId) });
}

export async function enqueueProgress(owner: string, bookingId: string, body: JobProgress) {
  await serial(async () => {
    const items = await read(owner);
    if (items.some((item) => item.bookingId === bookingId)) return;
    items.push(pendingProgressSchema.parse({ bookingId, body, key: randomUUID() }));
    const state = states.get(owner) ?? empty;
    await save(owner, items, {
      ...state,
      failure: state.failure?.id === bookingId ? undefined : state.failure,
    });
  });
  void flushProgress(owner);
}

// TEC-2: "đã đến" do server tự xác nhận từ GPS (trong 100 m); báo tay chỉ được nhận khi GPS yếu. Câu
// gốc "không có quyền" khiến thợ tưởng bị khóa, nên ở đây nói rõ thợ cần làm gì tiếp.
function rejectionMessage(to: JobProgress['to'], error: ApiError) {
  if (to === 'ARRIVED' && error.code === 'BOOKING_TRANSITION_FORBIDDEN')
    return 'Chưa xác nhận được bạn đang ở địa chỉ của khách. Hãy bật vị trí và giữ app mở, hệ thống sẽ tự báo đã đến khi bạn ở trong phạm vi 100 m.';
  return 'Không thể đồng bộ công việc. ' + error.message;
}

const running = new Set<string>();
export async function flushProgress(owner: string) {
  if (running.has(owner)) return;
  running.add(owner);
  try {
    let items: PendingProgress[] = [];
    await serial(async () => {
      items = await read(owner);
      let state = states.get(owner) ?? empty;
      if (items.length && !state.jobs.length) {
        state = { ...state, jobs: items.map((item) => item.bookingId) };
        publish(owner, state);
      }
    });
    for (const item of items) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      let rejected: string | undefined;
      try {
        const response = await api<unknown>('/technician/jobs/' + item.bookingId + '/progress', {
          method: 'PUT',
          body: item.body,
          idempotencyKey: item.key,
          ownerId: owner,
          signal: controller.signal,
        });
        technicianJobActionResponseSchema.parse(response);
      } catch (error) {
        if (
          !(error instanceof ApiError) ||
          [0, 401, 408, 429].includes(error.status) ||
          error.status >= 500 ||
          error.code === 'IDEMPOTENCY_IN_PROGRESS'
        )
          continue;
        rejected = rejectionMessage(item.body.to, error);
      } finally {
        clearTimeout(timer);
      }
      await serial(async () => {
        const current = await read(owner);
        const state = states.get(owner) ?? empty;
        await save(
          owner,
          current.filter((entry) => entry.key !== item.key),
          {
            ...state,
            revision: state.revision + 1,
            failure:
              rejected === undefined
                ? state.failure
                : { id: item.bookingId, message: rejected, to: item.body.to },
          },
        );
      });
      // A replay may describe an older status. Resolve the active job from the server.
      if (rejected === undefined) void syncTracking();
    }
  } catch {
    publish(owner, {
      ...(states.get(owner) ?? empty),
      failure: { id: '', message: 'Không thể đọc hoặc lưu cập nhật trên thiết bị.' },
    });
  } finally {
    running.delete(owner);
  }
}

export function useProgressSync() {
  const { user } = useAuth();
  const owner = user?.id;
  useEffect(() => {
    if (!owner) return;
    void flushProgress(owner);
    const timer = setInterval(() => void flushProgress(owner), 15000);
    return () => clearInterval(timer);
  }, [owner]);
}
