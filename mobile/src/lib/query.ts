/**
 * Tầng dữ liệu chung của app, chạy trên TanStack Query (cùng thư viện với web admin).
 * `useLoad` là cách duy nhất để một màn đọc dữ liệu:
 * - Màn được mở lại thì hiện ngay dữ liệu đã có rồi tải bản mới ở phía sau, không phải chờ khung trống.
 * - Nhiều chỗ cùng cần một dữ liệu (giỏ hàng, hồ sơ của mình) thì dùng chung một lần gọi.
 * - Mất mạng rồi có lại thì tự tải lại. Lỗi giữ nguyên dạng để màn phân biệt mất mạng với bị từ chối.
 * Dữ liệu nhớ luôn gắn với người đang đăng nhập và bị xóa sạch khi đăng xuất, nên đổi tài khoản trên cùng máy không thấy
 * dữ liệu của người trước.
 */
import { QueryClient, useQuery } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { useAuth } from '@/auth/auth-context';
import { onSessionChange } from './api-client';
import { useRealtimeReconnect } from './realtime/hooks';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Màn tự có nút Thử lại; thử ngầm chỉ làm khách chờ lâu hơn mới biết là lỗi.
      retry: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
  },
});

onSessionChange((user) => {
  if (!user) queryClient.clear();
});

/** Báo dữ liệu đã cũ sau khi sửa: chỗ nào đang hiện thì tải lại ngay, chỗ khác tải khi được mở. */
export function invalidate(...keys: string[]) {
  void queryClient.invalidateQueries({
    predicate: ({ queryKey }) => keys.includes(queryKey[1] as string),
  });
}

export function useLoad<T>(
  /** Mỗi dữ liệu một khóa; hai màn cùng khóa thì phải cùng hàm tải. */
  key: string,
  load: (signal: AbortSignal) => Promise<T>,
  { freshMs = 0 }: { /** Trong khoảng này mở lại màn không tải nữa. */ freshMs?: number } = {},
) {
  const owner = useAuth().user?.id ?? '';
  const { data, error, refetch } = useQuery({
    queryKey: [owner, key],
    queryFn: ({ signal }) => load(signal),
    staleTime: freshMs,
  });
  const reload = useCallback(() => void refetch(), [refetch]);
  useFocusEffect(
    useCallback(() => {
      const state = queryClient.getQueryState([owner, key]);
      const age = Date.now() - (state?.dataUpdatedAt ?? 0);
      // Lần mở đầu tiên đã có một lượt đang chạy, không hủy nó để gọi lại.
      if (state?.isInvalidated || age >= freshMs) void refetch({ cancelRefetch: false });
    }, [owner, key, freshMs, refetch]),
  );
  useRealtimeReconnect(reload);
  return { data, error: error ?? undefined, reload };
}
