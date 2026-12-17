import type { ChatMessage, ChatParticipantRole, ChatReadEvent } from '@homecare/shared';

/** Cũ trước, theo `createdAt` rồi `id` (cùng thứ tự với server). */
function compareMessages(a: ChatMessage, b: ChatMessage): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Gộp tin từ REST (trang mới, trang cũ hơn), từ socket và từ response khi gửi. Một tin có thể đến
 * hai lần (response + `chat.message_created`), nên gộp theo id; `readAt` đã có thì giữ.
 * Trả về danh sách cũ trước.
 */
export function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) {
    const existing = byId.get(message.id);
    byId.set(message.id, { ...message, readAt: message.readAt ?? existing?.readAt ?? null });
  }
  return [...byId.values()].sort(compareMessages);
}

/**
 * Áp `chat.read` (hoặc lần đánh dấu đã đọc của chính mình): tin của bên còn lại tính đến
 * `upToMessageId` có `readAt`. Mốc chưa có trong danh sách thì so theo id (UUIDv7, tăng theo thời
 * gian). Không có gì đổi thì trả lại đúng mảng cũ để màn không vẽ lại.
 */
export function applyRead(
  messages: ChatMessage[],
  read: Pick<ChatReadEvent, 'readerRole' | 'upToMessageId' | 'readAt'>,
): ChatMessage[] {
  const limit = messages.find(({ id }) => id === read.upToMessageId);
  const upToLimit = (message: ChatMessage) =>
    limit ? compareMessages(message, limit) <= 0 : message.id <= read.upToMessageId;

  let changed = false;
  const next = messages.map((message) => {
    if (message.senderRole === read.readerRole || message.readAt || !upToLimit(message)) {
      return message;
    }
    changed = true;
    return { ...message, readAt: read.readAt };
  });
  return changed ? next : messages;
}

/** Id tin mới nhất để gửi `POST /read`, khi còn tin của bên kia chưa đọc; ngược lại null. */
export function unreadUpTo(messages: ChatMessage[], myRole: ChatParticipantRole): string | null {
  const hasUnread = messages.some(({ senderRole, readAt }) => senderRole !== myRole && !readAt);
  return hasUnread ? (messages.at(-1)?.id ?? null) : null;
}
