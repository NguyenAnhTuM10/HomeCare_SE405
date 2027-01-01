/**
 * Tầng dữ liệu mạng xã hội, chợ (phần chọn món) và ví (docs/specs/market.md mục 4, 5).
 * Mọi phản hồi kiểm bằng schema dùng chung với server.
 */
import {
  affiliateDashboardSchema,
  directMessagePageSchema,
  directKeySchema,
  directKeysSchema,
  directMessageSchema,
  directThreadListSchema,
  directThreadSchema,
  itemPromoterListSchema,
  followResultSchema,
  marketItemCardSchema,
  marketPageSchema,
  orderWalletSchema,
  personPageSchema,
  showcaseEntrySchema,
  showcasePageSchema,
  socialPhotoUploadSchema,
  socialProfileSchema,
  withdrawalViewSchema,
  type ItemRef,
  type RecordReferralInput,
  type RequestWithdrawal,
  type SendDirectMessageInput,
  type UpdateSocialProfileInput,
} from '@homecare/shared';
import { photoForm } from '@/features/technician/reports/report';
import { api, ApiError } from '@/lib/api-client';
import { E2eeError } from './direct-e2ee';
import { invalidate } from '@/lib/query';

const id = encodeURIComponent;
const query = (values: Record<string, string | number | boolean | undefined | null>) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text ? '?' + text : '';
};

export async function getMe(signal?: AbortSignal) {
  return socialProfileSchema.parse(await api('/social/me', { signal }));
}
export async function updateMe(body: UpdateSocialProfileInput) {
  await api('/social/me', { method: 'PATCH', body });
  invalidate('me');
}
export async function uploadSocialPhoto(uri: string) {
  const body = await photoForm(uri, 'social.jpg');
  return socialPhotoUploadSchema.parse(await api('/social/photos', { method: 'POST', body }));
}
export async function getProfile(publicId: string, signal?: AbortSignal) {
  return socialProfileSchema.parse(await api('/social/profiles/' + id(publicId), { signal }));
}
export async function listPeople(
  publicId: string,
  kind: 'followers' | 'following',
  cursor?: string,
  signal?: AbortSignal,
) {
  return personPageSchema.parse(
    await api(`/social/profiles/${id(publicId)}/${kind}` + query({ cursor }), { signal }),
  );
}
export async function setFollow(publicId: string, follow: boolean) {
  return followResultSchema.parse(
    await api('/social/follows/' + id(publicId), { method: follow ? 'PUT' : 'DELETE' }),
  );
}

export async function listShowcase(publicId: string, cursor?: string, signal?: AbortSignal) {
  return showcasePageSchema.parse(
    await api(`/social/profiles/${id(publicId)}/showcase` + query({ cursor }), { signal }),
  );
}
export async function listMyShowcase(cursor?: string, signal?: AbortSignal) {
  return showcasePageSchema.parse(await api('/social/showcase' + query({ cursor }), { signal }));
}
export async function addShowcase(item: ItemRef) {
  const entry = showcaseEntrySchema.parse(
    await api('/social/showcase', { method: 'POST', body: { item } }),
  );
  invalidate('affiliate');
  return entry;
}
export async function removeShowcase(entryId: string) {
  await api<void>('/social/showcase/' + id(entryId), { method: 'DELETE' });
  invalidate('affiliate');
}

export const recordClick = (body: RecordReferralInput) =>
  api<void>('/social/clicks', { method: 'POST', body });

export async function listAffiliateItems(q?: string, cursor?: string, signal?: AbortSignal) {
  return marketPageSchema.parse(
    await api(
      '/market/items' + query({ affiliateOnly: true, sort: 'COMMISSION_DESC', q, cursor }),
      { signal },
    ),
  );
}

/** Mọi món đang bán trên chợ, mới nhất trước. */
export async function listMarketItems(q?: string, signal?: AbortSignal) {
  return marketPageSchema.parse(await api('/market/items' + query({ q }), { signal }));
}

/** Món đang bán của một người, gồm sản phẩm của shop và tin đồ cũ. */
export async function listSelling(publicId: string, cursor?: string, signal?: AbortSignal) {
  return marketPageSchema.parse(
    await api('/market/items' + query({ seller: publicId, cursor }), { signal }),
  );
}

export async function getItemCard(ref: ItemRef, signal?: AbortSignal) {
  return marketItemCardSchema.parse(
    await api(`/market/items/${ref.kind}/${id(ref.id)}`, { signal }),
  );
}

export async function getWallet(signal?: AbortSignal) {
  return orderWalletSchema.parse(await api('/orders/wallet', { signal }));
}

/** Gửi yêu cầu rút tiền. Cùng `idempotencyKey` thì server trả lại yêu cầu đã lập, không giữ tiền lần hai. */
export async function requestWithdrawal(body: RequestWithdrawal, idempotencyKey: string) {
  const result = withdrawalViewSchema.parse(
    await api('/orders/wallet/withdrawals', { method: 'POST', body, idempotencyKey }),
  );
  invalidate('wallet');
  return result;
}

/** Ai đang giới thiệu món của tôi; server từ chối nếu không phải chủ món. */
export async function listPromoters(item: ItemRef, signal?: AbortSignal) {
  return itemPromoterListSchema.parse(
    await api('/orders/affiliate/promoters' + query({ kind: item.kind, id: item.id }), { signal }),
  );
}

/** Số liệu tiếp thị liên kết của chính mình. */
export async function getAffiliate(signal?: AbortSignal) {
  return affiliateDashboardSchema.parse(await api('/orders/affiliate', { signal }));
}

export async function listThreads(signal?: AbortSignal) {
  return directThreadListSchema.parse(await api('/social/threads', { signal }));
}
export async function getThread(threadId: string) {
  return directThreadSchema.parse(await api('/social/threads/' + id(threadId)));
}
export async function openThread(
  target: { publicId: string } | { shopId: string } | { postId: string },
) {
  return directThreadSchema.parse(await api('/social/threads', { method: 'POST', body: target }));
}
export async function listMessages(threadId: string, cursor?: string | null) {
  return directMessagePageSchema.parse(
    await api(`/social/threads/${id(threadId)}/messages` + query({ cursor })),
  );
}
export async function sendMessage(threadId: string, body: SendDirectMessageInput) {
  return directMessageSchema.parse(
    await api(`/social/threads/${id(threadId)}/messages`, { method: 'POST', body }),
  );
}
export async function acceptThread(threadId: string) {
  return directThreadSchema.parse(
    await api(`/social/threads/${id(threadId)}/accept`, { method: 'POST' }),
  );
}
export async function registerDirectKey(publicKey: string) {
  return directKeySchema.parse(await api('/social/keys', { method: 'PUT', body: { publicKey } }));
}
export async function getDirectKeys(threadId: string) {
  return directKeysSchema.parse(await api(`/social/threads/${id(threadId)}/keys`));
}
export const declineThread = (threadId: string) =>
  api<void>(`/social/threads/${id(threadId)}/decline`, { method: 'POST' });
export const markThreadRead = (threadId: string) =>
  api<void>(`/social/threads/${id(threadId)}/read`, { method: 'POST' });

export function socialError(cause: unknown) {
  return cause instanceof ApiError || cause instanceof E2eeError
    ? cause.message
    : 'Có lỗi xảy ra. Vui lòng thử lại.';
}
