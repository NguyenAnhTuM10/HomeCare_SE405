/** Nối hàng đợi đăng video với máy thật: tệp trong bộ nhớ app, mạng, và vòng đời của app. */
import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { ApiError } from '@/lib/api-client';
import {
  communityError,
  createCommunityPost,
  getCommunityVideo,
  uploadCommunityVideo,
} from './community-api';
import { createPostQueue, type QueuedPost } from './post-queue';

const web = Platform.OS === 'web';
const RETRY_MS = 20_000;

function folder() {
  const place = new Directory(Paths.document, 'post-queue');
  place.create({ intermediates: true, idempotent: true });
  return place;
}
const listOf = (owner: string) => new File(folder(), `${owner}.json`);
const nameOf = (uri: string) => uri.slice(uri.lastIndexOf('/') + 1);

export const postQueue = createPostQueue({
  newId: randomUUID,
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  // Bản web chỉ để thử giao diện: tải lại trang là mất tệp nên không lưu.
  async load(owner) {
    if (web || !listOf(owner).exists) return [];
    const saved = JSON.parse(await listOf(owner).text()) as QueuedPost[];
    // iPhone đổi đường dẫn thư mục app sau mỗi lần cập nhật nên ghép lại từ tên tệp.
    return saved.map((post) => ({ ...post, uri: new File(folder(), nameOf(post.uri)).uri }));
  },
  async save(owner, posts) {
    if (!web) await listOf(owner).write(JSON.stringify(posts));
  },
  async keep(id, uri) {
    if (web) return uri;
    const copy = new File(folder(), `${id}.mp4`);
    await new File(uri).copy(copy);
    return copy.uri;
  },
  async drop(uri) {
    if (web || !uri.startsWith(folder().uri)) return;
    const file = new File(uri);
    if (file.exists) file.delete();
  },
  async upload(uri, onProgress, signal) {
    const { videoId, status } = await uploadCommunityVideo(uri, onProgress, signal);
    if (status === 'FAILED') throw new Error('Video này xử lý không được. Hãy chọn video khác.');
    return videoId;
  },
  async create(input) {
    const { id, hidden } = await createCommunityPost(input);
    return { id, held: hidden };
  },
  videoStatus: async (videoId) => (await getCommunityVideo(videoId)).status,
  explain(error) {
    if (!(error instanceof ApiError))
      return {
        message: error instanceof Error ? error.message : 'Không đăng được video này.',
        temporary: false,
        alreadyPosted: false,
      };
    return {
      message: communityError(error),
      temporary: [0, 401, 408, 429].includes(error.status) || error.status >= 500,
      alreadyPosted: error.code === 'COMMUNITY_VIDEO_INVALID',
    };
  },
});

export const usePostQueue = () =>
  useSyncExternalStore(postQueue.subscribe, postQueue.snapshot, postQueue.snapshot);

/** Đặt một chỗ ở gốc app. Bài chờ mạng được thử lại đều đặn và ngay khi người dùng mở lại app. */
export function usePostQueueRunner(owner: string | null) {
  useEffect(() => {
    void postQueue.use(owner);
    if (!owner) return;
    const timer = setInterval(() => void postQueue.flush(), RETRY_MS);
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') void postQueue.flush();
    });
    return () => {
      clearInterval(timer);
      app.remove();
    };
  }, [owner]);
}
