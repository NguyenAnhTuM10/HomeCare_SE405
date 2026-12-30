/**
 * Dữ liệu một khung chat bạn bè, theo cách gửi lại và tải bù của chat đồ cũ (features/resale/chat/use-chat).
 * Socket chỉ báo id nên mỗi tin mới phải tải lại trang đầu rồi gộp.
 */
import {
  directMessageEventSchema,
  directThreadEventSchema,
  ServerEvent,
  type DirectMessage,
  type DirectThread,
} from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api-client';
import { useRealtime, useRealtimeReconnect } from '@/lib/realtime';
import { directTimeline, mergeDirect, type PendingDirect } from './direct-chat-state';
import * as socialApi from './social-api';

type Data = {
  thread: DirectThread | null;
  messages: DirectMessage[];
  pending: PendingDirect[];
  cursor: string | null;
};
const empty: Data = { thread: null, messages: [], pending: [], cursor: null };

export function useDirectChat(threadId: string) {
  const [data, setData] = useState<Data>(empty);
  const [failure, setFailure] = useState<'gone' | 'error' | null>(null);
  const [error, setError] = useState('');
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [answering, setAnswering] = useState<'accept' | 'decline'>();
  const [focused, setFocused] = useState(false);
  const request = useRef(0);
  const olderLock = useRef(false);
  const markedRead = useRef<string | null>(null);

  const load = useCallback(async () => {
    const version = ++request.current;
    setError('');
    try {
      const [thread, page] = await Promise.all([
        socialApi.getThread(threadId),
        socialApi.listMessages(threadId),
      ]);
      if (version !== request.current) return;
      setFailure(null);
      setData((old) => {
        // Trang đầu không chạm tin đang có (mất mạng lâu) thì lấy con trỏ mới để tải bù phần hở.
        const gap = !page.items.some((item) => old.messages.some(({ id }) => id === item.id));
        return {
          ...old,
          thread,
          messages: mergeDirect(old.messages, page.items),
          cursor: !old.thread || gap ? page.nextCursor : old.cursor,
        };
      });
    } catch (cause) {
      if (version !== request.current) return;
      setFailure(cause instanceof ApiError && cause.code === 'NOT_FOUND' ? 'gone' : 'error');
      setError(socialApi.socialError(cause));
    }
  }, [threadId]);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      void load();
      return () => setFocused(false);
    }, [load]),
  );
  useRealtimeReconnect(() => void load());
  useRealtime(ServerEvent.DIRECT_MESSAGE_CREATED, (payload: unknown) => {
    const event = directMessageEventSchema.safeParse(payload);
    if (event.success && event.data.threadId === threadId) void load();
  });
  useRealtime(ServerEvent.DIRECT_THREAD_UPDATED, (payload: unknown) => {
    const event = directThreadEventSchema.safeParse(payload);
    if (event.success && event.data.threadId === threadId) void load();
  });

  const newestOther = data.messages.find((message) => !message.isMine);
  const unreadId = newestOther && !newestOther.readAt ? newestOther.id : null;
  useEffect(() => {
    if (!focused || !unreadId || markedRead.current === unreadId) return;
    markedRead.current = unreadId;
    void socialApi.markThreadRead(threadId).catch(() => {
      markedRead.current = null;
    });
  }, [focused, unreadId, threadId]);

  async function post(item: PendingDirect) {
    setError('');
    try {
      const message = await socialApi.sendMessage(threadId, {
        clientMessageId: item.clientMessageId,
        body: item.body,
        item: item.item?.ref,
        postId: item.postId,
      });
      setData((old) => ({
        ...old,
        messages: mergeDirect(old.messages, [message]),
        pending: old.pending.filter((p) => p.clientMessageId !== item.clientMessageId),
      }));
      // Lời mời còn mấy tin do server đếm, nên tải lại cả khi socket đang rớt.
      if (data.thread?.status === 'REQUEST_SENT') void load();
    } catch (cause) {
      setData((old) => ({
        ...old,
        pending: old.pending.map((p) =>
          p.clientMessageId === item.clientMessageId ? { ...p, state: 'failed' as const } : p,
        ),
      }));
      setError(socialApi.socialError(cause));
      // Hết lượt hay hết được nhắn thì ô nhập phải đổi theo; giữ nguyên câu báo lỗi.
      if (cause instanceof ApiError && cause.status === 409) {
        await load();
        setError(socialApi.socialError(cause));
      }
    }
  }

  function send(body: string, extra?: { item?: PendingDirect['item']; postId?: string }) {
    const item: PendingDirect = {
      clientMessageId: randomUUID(),
      body: body.trim(),
      item: extra?.item,
      postId: extra?.postId,
      createdAt: new Date().toISOString(),
      state: 'sending',
    };
    if (!item.body && !item.item && !item.postId) return;
    setData((old) => ({ ...old, pending: [...old.pending, item] }));
    void post(item);
  }

  function resend(clientMessageId: string) {
    const item = data.pending.find((p) => p.clientMessageId === clientMessageId);
    if (item?.state !== 'failed') return;
    setData((old) => ({
      ...old,
      pending: old.pending.map((p) =>
        p.clientMessageId === clientMessageId ? { ...p, state: 'sending' as const } : p,
      ),
    }));
    void post(item);
  }

  /** Chấp nhận trả cuộc đã mở nên ô nhập hiện ngay; từ chối thì màn gọi tự quay lại. */
  async function answer(accept: boolean, done?: () => void) {
    if (answering) return;
    setAnswering(accept ? 'accept' : 'decline');
    setError('');
    try {
      if (accept) {
        const thread = await socialApi.acceptThread(threadId);
        // Bỏ kết quả của lần tải đang chạy dở, nó còn mang trạng thái cũ.
        request.current++;
        setData((old) => ({ ...old, thread }));
      } else {
        await socialApi.declineThread(threadId);
        done?.();
      }
    } catch (cause) {
      await load();
      setError(socialApi.socialError(cause));
    } finally {
      setAnswering(undefined);
    }
  }

  async function loadOlder() {
    if (!data.cursor || olderLock.current) return;
    olderLock.current = true;
    setLoadingOlder(true);
    try {
      const page = await socialApi.listMessages(threadId, data.cursor);
      setData((old) => ({
        ...old,
        messages: mergeDirect(old.messages, page.items),
        cursor: page.nextCursor,
      }));
    } catch (cause) {
      setError(socialApi.socialError(cause));
    } finally {
      olderLock.current = false;
      setLoadingOlder(false);
    }
  }

  return {
    thread: data.thread,
    items: directTimeline(data.messages, data.pending),
    status: failure === 'gone' ? 'gone' : data.thread ? 'ready' : (failure ?? 'loading'),
    error,
    hasOlder: !!data.cursor,
    loadingOlder,
    reload: () => void load(),
    loadOlder: () => void loadOlder(),
    send,
    resend,
    answering,
    accept: () => void answer(true),
    decline: (done: () => void) => void answer(false, done),
  };
}
