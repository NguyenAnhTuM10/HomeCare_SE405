/**
 * Dữ liệu của một khung chat: lịch sử, tin đang gửi, đề nghị giá, đã đọc (spec mục 6.8, 6.9).
 * Màn hình chỉ đọc trạng thái và gọi hàm; socket, gộp tin và gửi lại nằm hết ở đây.
 */
import {
  ServerEvent,
  type ResaleMessage,
  type ResaleOffer,
  type ResaleOfferUpdated,
  type ResaleThread,
} from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRealtime, useRealtimeReconnect } from '@/lib/realtime';
import { ApiError } from '@/lib/api-client';
import * as chatApi from './chat-api';
import {
  applyOffer,
  chatErrorMessage,
  mergeMessages,
  timeline,
  type PendingMessage,
  type TimelineItem,
} from './chat-state';

export type ResaleChat = {
  thread: ResaleThread | null;
  items: TimelineItem[];
  status: 'loading' | 'ready' | 'gone' | 'error';
  error: string | null;
  hasOlder: boolean;
  loadingOlder: boolean;
  // Id đề nghị đang gửi trả lời, để khóa đúng hai nút của thẻ đó.
  answering: string | null;
  reload: () => void;
  loadOlder: () => void;
  send: (body: string) => void;
  resend: (clientMessageId: string) => void;
  answer: (offerId: string, accepted: boolean) => void;
};

/**
 * Yêu cầu:
 * - Tin gửi hiện ngay; lỗi thì giữ lại với trạng thái `failed`, gửi lại dùng đúng `clientMessageId` cũ.
 * - Nghe `RESALE_MESSAGE_CREATED`, `RESALE_OFFER_UPDATED` của đúng cuộc này; nối lại mạng thì tải lại trang đầu và
 *   gộp, không xóa tin cũ đã tải hay tin đang chờ.
 * - Chỉ đánh dấu đã đọc khi màn đang hiện và có tin mới của bên kia.
 * - Đề nghị đổi trạng thái thì cập nhật cả thẻ trong dòng thời gian lẫn `thread.activeOffer`.
 */
export function useResaleChat(threadId: string): ResaleChat {
  const [data, setData] = useState<ChatData>(emptyChat);
  const [failure, setFailure] = useState<'gone' | 'error' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [answering, setAnswering] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const request = useRef(0);
  const markedRead = useRef<string | null>(null);
  const olderLock = useRef(false);
  const answerLock = useRef(false);

  const load = useCallback(async () => {
    const version = ++request.current;
    setError(null);
    try {
      const [thread, page] = await Promise.all([
        chatApi.getThread(threadId),
        chatApi.listMessages(threadId),
      ]);
      if (version !== request.current) return;
      setFailure(null);
      setData((old) => {
        // Trang đầu không còn chạm tin đang có (mất mạng lâu) thì lấy con trỏ mới để tải bù phần hở.
        const gap = !page.items.some((item) => old.messages.some(({ id }) => id === item.id));
        return {
          ...old,
          thread,
          messages: mergeMessages(old.messages, page.items),
          cursor: !old.thread || gap ? page.nextCursor : old.cursor,
        };
      });
    } catch (cause) {
      if (version !== request.current) return;
      setFailure(cause instanceof ApiError && cause.code === 'NOT_FOUND' ? 'gone' : 'error');
      setError(chatErrorMessage(cause));
    }
  }, [threadId]);

  // Tải khi mở và mỗi lần quay lại màn; cờ `focused` quyết định việc đánh dấu đã đọc.
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      void load();
      return () => setFocused(false);
    }, [load]),
  );
  useRealtimeReconnect(() => void load());

  function addMessage(message: ResaleMessage) {
    setData((old) => ({
      ...old,
      messages: mergeMessages(old.messages, [message]),
      pending: old.pending.filter((item) => item.clientMessageId !== message.clientMessageId),
      thread: message.offer ? withOffer(old.thread, message.offer) : old.thread,
    }));
  }

  function updateOffer(offer: ResaleOffer) {
    setData((old) => ({
      ...old,
      messages: applyOffer(old.messages, offer),
      thread: withOffer(old.thread, offer),
    }));
  }

  useRealtime(ServerEvent.RESALE_MESSAGE_CREATED, (message: ResaleMessage) => {
    if (message.threadId === threadId) addMessage(message);
  });
  useRealtime(ServerEvent.RESALE_OFFER_UPDATED, (event: ResaleOfferUpdated) => {
    if (event.threadId !== threadId) return;
    updateOffer(event.offer);
    // Đề nghị bị đóng thường do tin đổi giá hoặc bị ẩn, nên đọc lại thẻ máy.
    if (event.offer.status === 'CLOSED') void load();
  });

  // Mục 6.8: chỉ đánh dấu khi màn đang hiện; mỗi tin của bên kia báo một lần, lỗi thì lần sau báo lại.
  const side = data.thread?.side;
  const newestOther = data.messages.find((message) => side && message.senderSide !== side);
  const unreadId = newestOther && !newestOther.readAt ? newestOther.id : null;
  useEffect(() => {
    if (!focused || !unreadId || markedRead.current === unreadId) return;
    markedRead.current = unreadId;
    void chatApi.markRead(threadId, unreadId).catch(() => {
      markedRead.current = null;
    });
  }, [focused, unreadId, threadId]);

  async function post({ clientMessageId, body }: PendingMessage) {
    setError(null);
    try {
      addMessage(await chatApi.sendMessage(threadId, { clientMessageId, body }));
    } catch (cause) {
      setData((old) => ({ ...old, pending: setState(old.pending, clientMessageId, 'failed') }));
      // Chuyển sang chỉ đọc không có sự kiện socket, nên tải lại để đổi ô nhập.
      if (cause instanceof ApiError && cause.code === 'CHAT_READ_ONLY') await load();
      setError(chatErrorMessage(cause));
    }
  }

  function send(body: string) {
    const item: PendingMessage = {
      clientMessageId: randomUUID(),
      body: body.trim(),
      createdAt: new Date().toISOString(),
      state: 'sending',
    };
    if (!item.body) return;
    setData((old) => ({ ...old, pending: [...old.pending, item] }));
    void post(item);
  }

  function resend(clientMessageId: string) {
    const item = data.pending.find((entry) => entry.clientMessageId === clientMessageId);
    if (item?.state !== 'failed') return;
    setData((old) => ({ ...old, pending: setState(old.pending, clientMessageId, 'sending') }));
    void post(item);
  }

  async function loadOlder() {
    const before = data.cursor;
    if (!before || olderLock.current) return;
    olderLock.current = true;
    setLoadingOlder(true);
    setError(null);
    try {
      const page = await chatApi.listMessages(threadId, before);
      setData((old) => ({
        ...old,
        messages: mergeMessages(old.messages, page.items),
        cursor: page.nextCursor,
      }));
    } catch (cause) {
      setError(chatErrorMessage(cause));
    } finally {
      olderLock.current = false;
      setLoadingOlder(false);
    }
  }

  async function answer(offerId: string, accepted: boolean) {
    if (answerLock.current) return;
    answerLock.current = true;
    setAnswering(offerId);
    setError(null);
    try {
      updateOffer(await chatApi.answerOffer(offerId, accepted));
    } catch (cause) {
      // Đề nghị có thể đã đóng ở server: đọc lại rồi mới báo lý do.
      await load();
      setError(chatErrorMessage(cause));
    } finally {
      answerLock.current = false;
      setAnswering(null);
    }
  }

  return {
    thread: data.thread,
    items: timeline(data.messages, data.pending),
    status: failure === 'gone' ? 'gone' : data.thread ? 'ready' : (failure ?? 'loading'),
    error,
    hasOlder: !!data.cursor,
    loadingOlder,
    answering,
    reload: () => void load(),
    loadOlder: () => void loadOlder(),
    send,
    resend,
    answer: (offerId, accepted) => void answer(offerId, accepted),
  };
}

type ChatData = {
  thread: ResaleThread | null;
  messages: ResaleMessage[];
  pending: PendingMessage[];
  cursor: string | null;
};

const emptyChat: ChatData = { thread: null, messages: [], pending: [], cursor: null };

const setState = (
  pending: PendingMessage[],
  clientMessageId: string,
  state: PendingMessage['state'],
) => pending.map((item) => (item.clientMessageId === clientMessageId ? { ...item, state } : item));

// Đề nghị PENDING hoặc ACCEPTED là đề nghị đang mở; trạng thái khác chỉ gỡ đúng đề nghị đang ghim.
function withOffer(thread: ResaleThread | null, offer: ResaleOffer): ResaleThread | null {
  if (!thread) return thread;
  if (offer.status === 'PENDING' || offer.status === 'ACCEPTED') {
    return { ...thread, activeOffer: offer };
  }
  return thread.activeOffer?.id === offer.id ? { ...thread, activeOffer: null } : thread;
}
