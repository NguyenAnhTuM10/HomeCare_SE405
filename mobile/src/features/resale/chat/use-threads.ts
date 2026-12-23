/**
 * Danh sách cuộc trò chuyện và tổng số chưa đọc (spec mục 6.8). Cập nhật bằng socket, nối lại mạng thì tải lại.
 */
import { ServerEvent, type ResaleMessage, type ResaleThread } from '@homecare/shared';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useRealtime, useRealtimeReconnect } from '@/lib/realtime';
import { getUnread, listThreads } from './chat-api';
import { bumpThread, chatErrorMessage } from './chat-state';

export type ResaleThreads = {
  threads: ResaleThread[];
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  refreshing: boolean;
  hasMore: boolean;
  refresh: () => void;
  loadMore: () => void;
};

export function useResaleThreads(): ResaleThreads {
  const [threads, setThreads] = useState<ResaleThread[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<ResaleThreads['status']>('loading');
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const request = useRef(0);
  const moreLock = useRef(false);
  // Danh sách hiện có, để biết tin mới thuộc cuộc chưa tải.
  const known = useRef(new Set<string>());
  known.current = new Set(threads.map((thread) => thread.id));

  // Tải lại trang đầu và bỏ các trang sau: thứ tự có thể đã đổi hoàn toàn.
  const load = useCallback(async () => {
    const version = ++request.current;
    setError(null);
    try {
      const page = await listThreads();
      if (version !== request.current) return;
      setThreads(page.items);
      setCursor(page.nextCursor);
      setStatus('ready');
    } catch (cause) {
      if (version !== request.current) return;
      setError(chatErrorMessage(cause));
      setStatus((old) => (old === 'ready' ? old : 'error'));
    } finally {
      if (version === request.current) setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  useRealtimeReconnect(() => void load());
  useRealtime(ServerEvent.RESALE_MESSAGE_CREATED, (message: ResaleMessage) => {
    if (known.current.has(message.threadId)) setThreads((old) => bumpThread(old, message));
    else void load();
  });

  async function loadMore() {
    if (!cursor || moreLock.current) return;
    moreLock.current = true;
    const version = request.current;
    setError(null);
    try {
      const page = await listThreads(cursor);
      // Đã tải lại trang đầu trong lúc chờ thì bỏ trang cũ này.
      if (version !== request.current) return;
      setThreads((old) => [
        ...old,
        ...page.items.filter((item) => !old.some(({ id }) => id === item.id)),
      ]);
      setCursor(page.nextCursor);
    } catch (cause) {
      setError(chatErrorMessage(cause));
    } finally {
      moreLock.current = false;
    }
  }

  return {
    threads,
    status,
    error,
    refreshing,
    hasMore: !!cursor,
    refresh: () => {
      setRefreshing(true);
      if (status === 'error') setStatus('loading');
      void load();
    },
    loadMore: () => void loadMore(),
  };
}

// Số trên nút Chat của trang mua; lỗi mạng thì giữ số cũ, không báo lỗi.
export function useResaleUnread(): number {
  const [count, setCount] = useState(0);
  const load = useCallback(() => {
    void getUnread()
      .then(setCount)
      .catch(() => undefined);
  }, []);
  useFocusEffect(load);
  useRealtimeReconnect(load);
  useRealtime(ServerEvent.RESALE_MESSAGE_CREATED, load);
  return count;
}
