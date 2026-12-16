import type { ChatMessage, ChatMessagePage, ChatSummary, ChatUnreadCount } from '@homecare/shared';
import { api } from '@/lib/api-client';

/** REST của chat khách–thợ (HC-45, docs/specs/booking-chat.md mục 4.1). */
const chatPath = (bookingId: string) => `/chats/${encodeURIComponent(bookingId)}`;

/** Số tin mỗi lần tải (server mặc định 30, tối đa 100). */
export const CHAT_PAGE_SIZE = 30;

export function getChat(bookingId: string) {
  return api<ChatSummary>(chatPath(bookingId));
}

/** Mới nhất trước; `before` là id tin cũ nhất đang có. */
export function listChatMessages(bookingId: string, before?: string) {
  const query = new URLSearchParams({ limit: String(CHAT_PAGE_SIZE) });
  if (before) query.set('before', before);
  return api<ChatMessagePage>(`${chatPath(bookingId)}/messages?${query}`);
}

export function sendChatMessage(bookingId: string, body: string) {
  return api<ChatMessage>(`${chatPath(bookingId)}/messages`, { method: 'POST', body: { body } });
}

export function markChatRead(bookingId: string, upToMessageId: string) {
  return api<ChatUnreadCount>(`${chatPath(bookingId)}/read`, {
    method: 'POST',
    body: { upToMessageId },
  });
}
