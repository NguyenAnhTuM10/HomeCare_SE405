/** Danh sách chat bạn bè và số chưa đọc; socket báo tin mới thì tải lại. */
import { ServerEvent, type DirectThread } from '@homecare/shared';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useRealtime, useRealtimeReconnect } from '@/lib/realtime';
import { totalUnread } from './direct-chat-state';
import { listThreads, socialError } from './social-api';

export function useDirectThreads() {
  const [threads, setThreads] = useState<DirectThread[]>();
  const [error, setError] = useState('');
  const version = useRef(0);
  const load = useCallback(async () => {
    const current = ++version.current;
    setError('');
    try {
      const next = await listThreads();
      if (current === version.current) setThreads(next);
    } catch (cause) {
      if (current === version.current) setError(socialError(cause));
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  useRealtimeReconnect(() => void load());
  useRealtime(ServerEvent.DIRECT_MESSAGE_CREATED, () => void load());
  useRealtime(ServerEvent.DIRECT_THREAD_UPDATED, () => void load());
  return {
    threads,
    error,
    unread: totalUnread(threads ?? []),
    reload: () => void load(),
  };
}
