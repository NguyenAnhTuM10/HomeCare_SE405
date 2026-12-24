// Tải dữ liệu cho màn mới: tải lại khi quay về màn, giữ dữ liệu cũ trong lúc làm mới, giữ lỗi để phân biệt
// mất mạng. Phản hồi của lần tải cũ (đổi tham số, rời màn) bị bỏ.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { useRealtimeReconnect } from '@/lib/realtime/hooks';

export function useResource<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{ load?: () => Promise<T>; data?: T; error?: unknown }>({});
  const [version, setVersion] = useState(0);
  useFocusEffect(
    useCallback(() => {
      // version đổi (Thử lại, sự kiện socket) thì effect chạy lại.
      void version;
      let active = true;
      void load().then(
        (data) => {
          if (active) setState({ load, data });
        },
        (error: unknown) => {
          if (active)
            setState((s) => ({ load, data: s.load === load ? s.data : undefined, error }));
        },
      );
      return () => {
        active = false;
      };
    }, [load, version]),
  );
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  useRealtimeReconnect(reload);
  const current = state.load === load;
  return {
    data: current ? state.data : undefined,
    error: current ? state.error : undefined,
    reload,
  };
}
