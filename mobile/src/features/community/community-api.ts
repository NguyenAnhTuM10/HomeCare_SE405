/**
 * Tầng dữ liệu Cộng đồng (spec §3): kiểm tra phản hồi qua schema dùng chung.
 * Ảnh luôn qua API có xác thực, như ảnh riêng của hồ sơ đồ cũ.
 */
import {
  communityCommentPageSchema,
  communityCommentSchema,
  communityLikeSchema,
  communityPhotoUploadSchema,
  communityPostPageSchema,
  communityPostSchema,
  type CommunityTopic,
  type CreateCommunityPostInput,
} from '@homecare/shared';
import { api, API_BASE_URL, ApiError, getAccessToken } from '@/lib/api-client';
import { photoForm } from '@/features/technician/reports/report';

const posts = '/community/posts';
const postPath = (id: string) => posts + '/' + encodeURIComponent(id);

function search(values: Record<string, string | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value) params.set(key, value);
  }
  return '?' + params.toString();
}

export async function listCommunity(topic?: CommunityTopic, cursor?: string, signal?: AbortSignal) {
  return communityPostPageSchema.parse(await api(posts + search({ topic, cursor }), { signal }));
}

export async function getCommunityPost(id: string, signal?: AbortSignal) {
  return communityPostSchema.parse(await api(postPath(id), { signal }));
}

export async function createCommunityPost(body: CreateCommunityPostInput) {
  return communityPostSchema.parse(await api(posts, { method: 'POST', body }));
}

export async function uploadCommunityPhoto(uri: string) {
  const body = await photoForm(uri, 'community.jpg');
  return communityPhotoUploadSchema.parse(await api('/community/photos', { method: 'POST', body }));
}

export const deleteCommunityPost = (id: string) => api<void>(postPath(id), { method: 'DELETE' });

export async function listCommunityComments(id: string, cursor?: string, signal?: AbortSignal) {
  return communityCommentPageSchema.parse(
    await api(postPath(id) + '/comments' + search({ cursor }), { signal }),
  );
}

export async function commentOnCommunityPost(id: string, body: string) {
  return communityCommentSchema.parse(
    await api(postPath(id) + '/comments', {
      method: 'POST',
      body: { body },
    }),
  );
}

export const deleteCommunityComment = (id: string, commentId: string) =>
  api<void>(postPath(id) + '/comments/' + encodeURIComponent(commentId), { method: 'DELETE' });

export async function likeCommunityPost(id: string, liked: boolean) {
  return communityLikeSchema.parse(
    await api(postPath(id) + '/like', {
      method: liked ? 'PUT' : 'DELETE',
    }),
  );
}

export const reportCommunityPost = (id: string, reason: string) =>
  api<void>(postPath(id) + '/reports', { method: 'POST', body: { reason } });

export function communityPhotoSource(id: string, photoId: string) {
  const token = getAccessToken();
  return {
    uri:
      API_BASE_URL +
      '/community/media/' +
      encodeURIComponent(id) +
      '/' +
      encodeURIComponent(photoId),
    headers: token ? { Authorization: 'Bearer ' + token } : undefined,
  };
}

export function communityError(cause: unknown) {
  return cause instanceof ApiError ? cause.message : 'Có lỗi xảy ra. Vui lòng thử lại.';
}
