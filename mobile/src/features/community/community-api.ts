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
  communityVideoStatusSchema,
  communityVideoUploadSchema,
  type CommunityTopic,
  type HomeCategory,
  type CreateCommunityCommentInput,
  type ErrorCode,
  type CreateCommunityPostInput,
} from '@homecare/shared';
import { Platform } from 'react-native';
import { api, API_BASE_URL, ApiError, getAccessToken, refreshSession } from '@/lib/api-client';
import type { Feed } from './feed-logic';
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

export type FeedOptions = {
  kind?: 'POST' | 'VIDEO';
  feed?: 'ALL' | Feed;
  author?: string;
  topic?: CommunityTopic;
  category?: HomeCategory;
};

export async function listCommunity(options: FeedOptions, cursor?: string, signal?: AbortSignal) {
  return communityPostPageSchema.parse(
    await api(posts + search({ ...options, cursor }), { signal }),
  );
}

/** Bài này và người đăng bớt hiện trong "Dành cho bạn". */
export const dismissCommunityPost = (id: string) =>
  api<void>(postPath(id) + '/dismiss', { method: 'POST' });

// Lượt xem video tính sau 3 giây, bài viết thì khi mở đọc; server tự bỏ trùng trong ngày và bỏ chủ bài.
// Video báo thêm số giây đã xem để server biết bài nào giữ được người xem.
export const viewCommunityPost = (id: string, watchedSeconds?: number) =>
  api<void>(postPath(id) + '/views', {
    method: 'POST',
    body: watchedSeconds === undefined ? undefined : { watchedSeconds },
  });

export async function getCommunityVideo(videoId: string, signal?: AbortSignal) {
  return communityVideoStatusSchema.parse(
    await api('/community/videos/' + encodeURIComponent(videoId), { signal }),
  );
}

async function videoForm(uri: string) {
  const body = new FormData();
  if (Platform.OS === 'web') {
    body.append('video', await (await fetch(uri)).blob(), 'video.mp4');
  } else {
    body.append('video', { uri, name: 'video.mp4', type: 'video/mp4' } as unknown as Blob);
  }
  return body;
}

/** Dùng XMLHttpRequest vì `fetch` không báo tiến độ tải lên. Hết hạn token thì gia hạn một lần. */
export async function uploadCommunityVideo(
  uri: string,
  onProgress: (ratio: number) => void,
  signal?: AbortSignal,
) {
  const body = await videoForm(uri);
  const attempt = () =>
    new Promise<{ status: number; text: string }>((resolve, reject) => {
      const request = new XMLHttpRequest();
      const offline = () =>
        reject(new ApiError(0, 'INTERNAL', 'Không thể kết nối máy chủ. Kiểm tra mạng và thử lại.'));
      request.open('POST', API_BASE_URL + '/community/videos');
      request.setRequestHeader('x-client-type', 'mobile');
      const token = getAccessToken();
      if (token) request.setRequestHeader('Authorization', 'Bearer ' + token);
      request.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress(event.loaded / event.total);
      };
      request.onload = () => resolve({ status: request.status, text: request.responseText });
      request.onerror = offline;
      request.onabort = offline;
      signal?.addEventListener('abort', () => request.abort());
      request.send(body);
    });
  let result = await attempt();
  if (result.status === 401 && (await refreshSession())) result = await attempt();
  const data = safeJson(result.text);
  if (result.status < 200 || result.status >= 300) {
    const error = data as { code?: ErrorCode; message?: string } | null;
    throw new ApiError(
      result.status,
      error?.code ?? 'INTERNAL',
      error?.message ?? 'Không tải được video lên. Vui lòng thử lại.',
    );
  }
  return communityVideoUploadSchema.parse(data);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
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

export async function commentOnCommunityPost(id: string, body: CreateCommunityCommentInput) {
  return communityCommentSchema.parse(
    await api(postPath(id) + '/comments', { method: 'POST', body }),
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

export const reportCommunityComment = (id: string, commentId: string, reason: string) =>
  api<void>(postPath(id) + '/comments/' + encodeURIComponent(commentId) + '/reports', {
    method: 'POST',
    body: { reason },
  });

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
