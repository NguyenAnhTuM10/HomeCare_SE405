/**
 * Hàng đợi đăng video: bấm Đăng xong là đi làm việc khác, video tải lên ở nền (spec community mục 4).
 * File này chỉ có luật, mọi thứ chạm tới máy (mạng, tệp, đồng hồ) nhận từ ngoài để kiểm thử được; phần nối thật ở
 * `post-queue-app.ts`.
 *
 * Mỗi bước xong là lưu xuống máy: tắt app giữa chừng thì lần mở sau làm tiếp từ bước đó, không tải lại từ đầu.
 */
import type { CreateCommunityPostInput } from '@homecare/shared';

export type QueuedPost = {
  id: string;
  /** Khu vực của người đăng, để nút "Xem" mở đúng chỗ. */
  base: '/customer/community' | '/technician/community';
  uri: string;
  input: Omit<CreateCommunityPostInput, 'videoId' | 'photoKeys'>;
  /** WAITING: chờ tới lượt hoặc chờ có mạng. PROCESSING: đã đăng, server đang nén video. */
  status: 'WAITING' | 'UPLOADING' | 'PROCESSING' | 'DONE' | 'FAILED';
  progress: number;
  videoId?: string;
  postId?: string;
  /** Bộ lọc giữ bài lại chờ duyệt, nên không báo là đã lên Cộng đồng. */
  held?: boolean;
  /** Đã gửi lệnh tạo bài ít nhất một lần; mất câu trả lời thì lần gửi lại bị từ chối vì video đã có bài. */
  sent?: boolean;
  error?: string;
};

export type QueueDeps = {
  load(owner: string): Promise<QueuedPost[]>;
  save(owner: string, posts: QueuedPost[]): Promise<void>;
  /** Chép video về chỗ hệ điều hành không tự xóa; trả đường dẫn mới. */
  keep(id: string, uri: string): Promise<string>;
  drop(uri: string): Promise<void>;
  upload(uri: string, onProgress: (ratio: number) => void, signal: AbortSignal): Promise<string>;
  create(input: CreateCommunityPostInput): Promise<{ id: string; held: boolean }>;
  videoStatus(videoId: string): Promise<'PROCESSING' | 'READY' | 'FAILED'>;
  wait(ms: number): Promise<void>;
  newId(): string;
  /** Câu báo cho người dùng, và lỗi này có tự hết khi thử lại không (mất mạng, server bận). */
  explain(error: unknown): { message: string; temporary: boolean; alreadyPosted: boolean };
};

const POLL_MS = 3000;
/** Khoảng 5 phút. Lâu hơn thì thôi hỏi: bài đã đăng, video sẽ tự hiện khi server nén xong. */
const POLL_TIMES = 100;

export function createPostQueue(deps: QueueDeps) {
  let owner: string | null = null;
  let posts: QueuedPost[] = [];
  let running = false;
  let upload: AbortController | undefined;
  const listeners = new Set<() => void>();

  const publish = (next: QueuedPost[]) => {
    posts = next;
    listeners.forEach((listener) => listener());
  };
  const patch = (id: string, change: Partial<QueuedPost>) =>
    publish(posts.map((post) => (post.id === id ? { ...post, ...change } : post)));
  /** Bài đã xong chỉ giữ trên màn để báo, không lưu lại. */
  const persist = async (who: string) => {
    if (who === owner)
      await deps.save(
        who,
        posts.filter(({ status }) => status !== 'DONE'),
      );
  };
  const find = (id: string) => posts.find((post) => post.id === id);

  async function run(who: string, id: string) {
    const live = () => who === owner && !!find(id);
    const step = async (change: Partial<QueuedPost>) => {
      patch(id, change);
      await persist(who);
    };
    try {
      let { videoId } = find(id)!;
      if (!videoId) {
        patch(id, { status: 'UPLOADING', progress: 0, error: undefined });
        upload = new AbortController();
        const report = (progress: number) => live() && patch(id, { progress });
        videoId = await deps.upload(find(id)!.uri, report, upload.signal);
        if (!live()) return;
        await step({ videoId, progress: 1 });
      }
      if (!find(id)!.postId) {
        const resent = find(id)!.sent;
        await step({ status: 'PROCESSING', sent: true, error: undefined });
        try {
          const { id: postId, held } = await deps.create({ ...find(id)!.input, videoId });
          if (!live()) return;
          await step({ postId, held });
        } catch (error) {
          if (!resent || !deps.explain(error).alreadyPosted) throw error;
        }
      }
      if (!live()) return;
      await deps.drop(find(id)!.uri);
      await follow(id, videoId, live);
      if (live()) await persist(who);
    } catch (error) {
      if (!live()) return;
      const { message, temporary } = deps.explain(error);
      await step({ status: temporary ? 'WAITING' : 'FAILED', error: message, progress: 0 });
    }
  }

  async function follow(id: string, videoId: string, live: () => boolean) {
    for (let turn = 0; turn < POLL_TIMES && live(); turn++) {
      // Mất mạng lúc hỏi thăm không phải lỗi của bài: hỏi lại lượt sau.
      const status = await deps.videoStatus(videoId).catch(() => 'PROCESSING' as const);
      if (!live()) return;
      if (status === 'READY') return patch(id, { status: 'DONE' });
      if (status === 'FAILED')
        return patch(id, {
          status: 'DONE',
          error: 'Bài đã đăng nhưng video này không xử lý được. Bạn xóa bài rồi chọn video khác.',
        });
      await deps.wait(POLL_MS);
    }
    if (live()) patch(id, { status: 'DONE' });
  }

  /** Lần lượt từng bài, để hai video không giành mạng của nhau. Mỗi lượt gọi chỉ thử mỗi bài một lần. */
  async function flush() {
    const who = owner;
    if (!who || running) return;
    running = true;
    const tried = new Set<string>();
    try {
      for (;;) {
        const next = posts.find(
          ({ id, status }) => !tried.has(id) && status !== 'DONE' && status !== 'FAILED',
        );
        if (!next || who !== owner) break;
        tried.add(next.id);
        await run(who, next.id);
      }
    } finally {
      running = false;
    }
    // Đổi tài khoản giữa chừng: chạy tiếp cho người mới.
    if (owner && who !== owner) void flush();
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    snapshot: () => posts,
    /** Gọi khi đăng nhập, đăng xuất hoặc đổi tài khoản. Bài của ai nằm yên trên máy chờ người đó quay lại. */
    async use(next: string | null) {
      if (next === owner) return;
      owner = next;
      upload?.abort();
      publish([]);
      if (!next) return;
      const saved = await deps.load(next).catch(() => []);
      if (owner !== next) return;
      const added = posts;
      publish([
        ...saved.map((post) => (post.status === 'FAILED' ? post : waiting(post))),
        ...added,
      ]);
      void flush();
    },
    async add(post: Pick<QueuedPost, 'base' | 'uri' | 'input'>) {
      if (!owner) return;
      const who = owner;
      const id = deps.newId();
      // Không chép được (máy gần đầy) thì vẫn đăng từ tệp gốc, chỉ mất phần đăng tiếp sau khi tắt app.
      const uri = await deps.keep(id, post.uri).catch(() => post.uri);
      if (who !== owner) return;
      publish([...posts, { ...post, uri, id, status: 'WAITING', progress: 0 }]);
      await persist(who).catch(() => undefined);
      void flush();
    },
    flush,
    async retry(id: string) {
      patch(id, { status: 'WAITING', error: undefined });
      await flush();
    },
    /** Bỏ hẳn một bài đang chờ, hoặc cất thông báo của bài đã xong. */
    async remove(id: string) {
      const post = find(id);
      if (!post || !owner) return;
      if (post.status === 'UPLOADING') upload?.abort();
      const who = owner;
      publish(posts.filter((entry) => entry.id !== id));
      if (post.status !== 'DONE') await deps.drop(post.uri);
      await persist(who);
    },
  };
}

const waiting = (post: QueuedPost): QueuedPost => ({ ...post, status: 'WAITING', progress: 0 });
