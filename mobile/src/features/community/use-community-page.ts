/**
 * Tải từng trang bài hoặc bình luận (spec §3), làm mới khi màn hình lấy lại focus.
 * `keepMs`: quay lại màn trong khoảng này thì giữ nguyên danh sách đang đọc, để bảng tin xếp hạng không đổi thứ tự
 * ngay dưới tay người dùng; kéo xuống thì vẫn làm mới.
 * Hủy yêu cầu cũ khi đổi bộ lọc hay làm mới để phản hồi đến muộn không ghi đè.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { communityError } from './community-api';

type Page<T> = { items: T[]; nextCursor: string | null };

export function useCommunityPage<T extends { id: string }>(
  key: string,
  load: (cursor: string | undefined, signal: AbortSignal) => Promise<Page<T>>,
  enabled = true,
  keepMs = 0,
) {
  const [state, setState] = useState<{
    key: string;
    page: Page<T>;
    error: string;
    cause?: unknown;
    loading: boolean;
    appending: boolean;
  }>();
  const pending = useRef<AbortController | null>(null);
  const loaded = useRef({ key: '', at: 0 });
  const current = state?.key === key ? state : undefined;

  const request = useCallback(
    async (previous?: Page<T>) => {
      pending.current?.abort();
      const task = new AbortController();
      pending.current = task;
      const empty = { items: [], nextCursor: null };
      setState((old) => ({
        key,
        page: old?.key === key ? old.page : empty,
        error: '',
        loading: true,
        appending: !!previous,
      }));
      try {
        const next = await load(previous?.nextCursor ?? undefined, task.signal);
        if (task.signal.aborted) return;
        if (!previous) loaded.current = { key, at: Date.now() };
        setState((old) => {
          // Ghép trang vào dữ liệu đang hiện để giữ số thích vừa được cập nhật.
          const items = previous && old?.key === key ? old.page.items : [];
          const seen = new Set(items.map(({ id }) => id));
          return {
            key,
            page: { ...next, items: [...items, ...next.items.filter(({ id }) => !seen.has(id))] },
            error: '',
            loading: false,
            appending: false,
          };
        });
      } catch (cause) {
        if (task.signal.aborted) return;
        setState((old) => ({
          key,
          page: old?.key === key ? old.page : empty,
          error: communityError(cause),
          cause,
          loading: false,
          appending: !!previous,
        }));
      } finally {
        if (pending.current === task) pending.current = null;
      }
    },
    [key, load],
  );

  useFocusEffect(
    useCallback(() => {
      const { key: done, at } = loaded.current;
      const kept = done === key && Date.now() - at < keepMs;
      if (enabled && !kept) void request();
      return () => pending.current?.abort();
    }, [enabled, request, key, keepMs]),
  );

  function changeItems(update: (items: T[]) => T[]) {
    setState((old) =>
      old?.key === key ? { ...old, page: { ...old.page, items: update(old.page.items) } } : old,
    );
  }

  const reload = () => void request();
  const more = () => {
    if (!pending.current && current?.page.nextCursor) void request(current.page);
  };

  return {
    items: current?.page.items ?? [],
    error: current?.error ?? '',
    cause: current?.cause,
    loading: enabled && (current?.loading ?? true),
    hasMore: Boolean(current?.page.nextCursor),
    refreshing: !!current?.loading && !current.appending && current.page.items.length > 0,
    reload,
    more,
    retry: current?.appending ? more : reload,
    changeItems,
  };
}
