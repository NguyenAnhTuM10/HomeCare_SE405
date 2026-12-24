/**
 * Tải một giá trị khi màn được focus: đang tải, lỗi (giữ nguyên lỗi để `ErrorState` phân biệt mất mạng), dữ liệu.
 * Phản hồi cũ đến muộn bị bỏ qua.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

export function useLoad<T>(key: string, load: (signal: AbortSignal) => Promise<T>) {
  const [state, setState] = useState<{ key: string; data?: T; error?: unknown }>({ key });
  const [version, setVersion] = useState(0);
  useFocusEffect(
    useCallback(() => {
      const task = new AbortController();
      void load(task.signal)
        .then((data) => {
          if (!task.signal.aborted) setState({ key, data });
        })
        .catch((error: unknown) => {
          if (!task.signal.aborted)
            setState((old) => ({ key, data: old.key === key ? old.data : undefined, error }));
        });
      return () => task.abort();
      // `load` đổi theo `key`; `version` để tải lại theo yêu cầu.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, version]),
  );
  const current = state.key === key ? state : undefined;
  return {
    data: current?.data,
    error: current?.error,
    reload: () => setVersion((v) => v + 1),
    set: (data: T) => setState({ key, data }),
  };
}
