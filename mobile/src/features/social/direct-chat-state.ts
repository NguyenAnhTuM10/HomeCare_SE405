/** Luật thuần của chat bạn bè: gộp tin REST và socket, tin đang chờ gửi. Không import React hay API. */
import type { DirectMessage, DirectThread, ItemRef } from '@homecare/shared';

export type PendingDirect = {
  clientMessageId: string;
  body: string;
  item?: { ref: ItemRef; title: string };
  postId?: string;
  createdAt: string;
  state: 'sending' | 'failed';
};

export type DirectTimelineItem =
  | { kind: 'message'; key: string; message: DirectMessage }
  | { kind: 'pending'; key: string; pending: PendingDirect };

export function mergeDirect(current: DirectMessage[], incoming: DirectMessage[]): DirectMessage[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
  );
}

/** Danh sách đảo ngược: tin chờ nằm dưới cùng; tin chờ đã có bản thật thì bỏ. */
export function directTimeline(
  messages: DirectMessage[],
  pending: PendingDirect[],
): DirectTimelineItem[] {
  const arrived = new Set(messages.map((message) => message.clientMessageId));
  const waiting = pending
    .filter((item) => !arrived.has(item.clientMessageId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return [
    ...waiting.map((item) => ({
      kind: 'pending' as const,
      key: item.clientMessageId,
      pending: item,
    })),
    ...messages.map((message) => ({
      kind: 'message' as const,
      key: message.clientMessageId,
      message,
    })),
  ];
}

export const totalUnread = (threads: DirectThread[]) =>
  threads.reduce((sum, thread) => sum + thread.unread, 0);

/** Ba nhóm của hộp thư: lời mời mình nhận, cuộc riêng còn lại, và cuộc với gian hàng. */
export function splitInbox(threads: DirectThread[]) {
  const own = threads.filter((thread) => !thread.shop);
  return {
    requests: own.filter((thread) => thread.status === 'REQUEST_RECEIVED'),
    chats: own.filter((thread) => thread.status !== 'REQUEST_RECEIVED'),
    shops: threads.filter((thread) => thread.shop),
  };
}
