/** Luật thuần của màn lướt video và của việc tải video lên (spec market mục 4.4, 4.5). */
import { COMMUNITY_VIDEO_MAX_BYTES, COMMUNITY_VIDEO_MAX_SECONDS } from '@homecare/shared';

/** Chỉ giữ tối đa 3 trình phát: video đang xem, video trước và video kế (để tải trước). */
export function shouldMountPlayer(index: number, active: number): boolean {
  return Math.abs(index - active) <= 1;
}

/** Lý do không gửi được video, hoặc null. `seconds`, `bytes` không biết thì để server kiểm. */
export function videoProblem(seconds: number | null, bytes: number | null): string | null {
  // Nhiều máy báo dư vài chục mili giây so với giới hạn khi quay đúng 60 giây.
  if (seconds !== null && seconds > COMMUNITY_VIDEO_MAX_SECONDS + 0.5) {
    return `Video dài quá ${COMMUNITY_VIDEO_MAX_SECONDS} giây. Hãy cắt ngắn rồi chọn lại.`;
  }
  if (bytes !== null && bytes > COMMUNITY_VIDEO_MAX_BYTES) {
    return `Video nặng quá ${COMMUNITY_VIDEO_MAX_BYTES / 1024 / 1024} MB. Hãy chọn video ngắn hơn.`;
  }
  return null;
}

/** Hai lần chạm cách nhau dưới 300ms là chạm đúp. */
export const isDoubleTap = (previous: number, now: number) => now - previous < 300;

/** Lượt xem tính sau 3 giây, mỗi bài chỉ gọi một lần trong một phiên màn. */
export const VIEW_AFTER_MS = 3000;

export type Watched = { total: number; at: number | null };

/**
 * Cộng dồn số giây thật sự đã phát qua các mốc tiến độ. Video tự lặp nên mốc quay về đầu vẫn là xem tiếp;
 * nhảy xa (phát lại từ chỗ cũ) thì không tính.
 */
export function addWatched({ total, at }: Watched, next: number, duration: number): Watched {
  if (at === null) return { total, at: next };
  const step = next >= at ? next - at : duration - at + next;
  return { total: step > 0 && step <= 1.5 ? total + step : total, at: next };
}
