/**
 * Tầng dữ liệu của chat và trả giá đồ cũ (spec mục 7). Kiểm mọi phản hồi bằng schema dùng chung với server.
 */
import {
  resaleMessagePageSchema,
  resaleMessageSchema,
  resaleOfferSchema,
  resaleThreadPageSchema,
  resaleThreadSchema,
  resaleUnreadSchema,
  type CreateResaleOfferInput,
  type SendResaleMessageInput,
} from '@homecare/shared';
import { api } from '@/lib/api-client';

const threadPath = (id: string) => '/resale/threads/' + encodeURIComponent(id);
const listingPath = (id: string) => '/resale/listings/' + encodeURIComponent(id);

// Mở hoặc lấy lại cuộc trò chuyện của mình về một tin.
export async function openThread(listingId: string) {
  return resaleThreadSchema.parse(
    await api(listingPath(listingId) + '/thread', { method: 'POST' }),
  );
}

export async function listThreads(cursor?: string | null) {
  return resaleThreadPageSchema.parse(
    await api('/resale/threads' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '')),
  );
}

export async function getThread(id: string) {
  return resaleThreadSchema.parse(await api(threadPath(id)));
}

// Mới nhất trước; `before` là id tin cũ nhất đang có.
export async function listMessages(id: string, before?: string | null) {
  return resaleMessagePageSchema.parse(
    await api(threadPath(id) + '/messages' + (before ? '?before=' + before : '')),
  );
}

export async function sendMessage(id: string, body: SendResaleMessageInput) {
  return resaleMessageSchema.parse(
    await api(threadPath(id) + '/messages', { method: 'POST', body }),
  );
}

export async function markRead(id: string, upToMessageId: string) {
  return resaleUnreadSchema.parse(
    await api(threadPath(id) + '/read', { method: 'POST', body: { upToMessageId } }),
  );
}

export async function getUnread() {
  return resaleUnreadSchema.parse(await api('/resale/unread')).unreadCount;
}

// Trả về thẻ trả giá trong chat, nên biết luôn `threadId` để mở khung chat.
export async function createOffer(
  listingId: string,
  body: CreateResaleOfferInput,
  idempotencyKey: string,
) {
  return resaleMessageSchema.parse(
    await api(listingPath(listingId) + '/offers', { method: 'POST', body, idempotencyKey }),
  );
}

export async function answerOffer(offerId: string, accepted: boolean) {
  return resaleOfferSchema.parse(
    await api(
      '/resale/offers/' + encodeURIComponent(offerId) + (accepted ? '/accept' : '/decline'),
      { method: 'POST' },
    ),
  );
}
