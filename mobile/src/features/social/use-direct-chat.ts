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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '@/lib/api-client';
import { useRealtime, useRealtimeReconnect } from '@/lib/realtime';
import { directTimeline, mergeDirect, type PendingDirect } from './direct-chat-state';
import { E2eeError, showMessages, type ThreadSession } from './direct-e2ee';
import * as socialApi from './social-api';
import { useE2ee } from './use-e2ee';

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
  // `undefined`: đang lấy khóa; `null`: chưa lấy được.
  const [session, setSession] = useState<ThreadSession | null>();
  const e2ee = useE2ee();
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
      // Cuộc với gian hàng không mã hóa. Lấy khóa hỏng thì tin vẫn hiện, chỉ phần mã hóa báo không đọc được.
      if (thread.shop || !e2ee) return;
      const next = await e2ee.open(threadId, thread.person.publicId).catch(() => null);
      // Khóa lấy được thì dùng luôn, kể cả khi lượt tải này đã bị lượt mới hơn thay.
      if (next || version === request.current) setSession(next);
    } catch (cause) {
      if (version !== request.current) return;
      setFailure(cause instanceof ApiError && cause.code === 'NOT_FOUND' ? 'gone' : 'error');
      setError(socialApi.socialError(cause));
    }
  }, [threadId, e2ee]);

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
      const input = {
        clientMessageId: item.clientMessageId,
        body: item.body,
        item: item.item?.ref,
        postId: item.postId,
      };
      const thread = data.thread!;
      let message: DirectMessage;
      if (thread.shop) message = await socialApi.sendMessage(threadId, input);
      else {
        // Chưa sẵn sàng thì báo lỗi, không bao giờ gửi thẳng chữ thường.
        if (!e2ee) throw new E2eeError('Phiên đăng nhập chưa sẵn sàng, hãy thử lại.');
        const sent = await e2ee.send(threadId, thread.person.publicId, input, (outgoing) =>
          socialApi.sendMessage(threadId, outgoing),
        );
        setSession(sent.session);
        message = sent.message;
      }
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

  const messages = useMemo(() => showMessages(data.messages, session), [data.messages, session]);

  return {
    thread: data.thread,
    session,
    items: directTimeline(messages, data.pending, session?.changedAt),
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
