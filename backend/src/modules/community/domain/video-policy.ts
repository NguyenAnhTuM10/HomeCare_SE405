/** Luật ngày Việt Nam và HTTP byte range. */
export function vietnamDay(now: Date): Date {
  const dayMs = 86_400_000;
  return new Date(Math.floor((now.getTime() + 7 * 3_600_000) / dayMs) * dayMs);
}

export function byteRange(header: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || size <= 0) return null;
  const [, first, last] = match;
  if (!first && !last) return null;
  const suffix = !first;
  const start = suffix ? Math.max(size - Number(last), 0) : Number(first);
  const end = suffix || !last ? size - 1 : Math.min(Number(last), size - 1);
  return Number.isSafeInteger(start) && start <= end && start < size ? { start, end } : null;
}

/** Server tự tính phần trăm đã xem từ số giây app báo; video chưa biết độ dài thì không tính. */
export function watchedPercent(
  seconds: number | undefined,
  duration: number | null,
): number | null {
  if (seconds === undefined || !duration) return null;
  return Math.min(100, Math.max(0, Math.round((seconds / duration) * 100)));
}

/** Video từ 5 giây mà lướt qua dưới 20% thì chưa phải quan tâm. */
const SKIP_UNDER = 20;
const SKIP_FROM_SECONDS = 5;
const FINISH_FROM = 80;

/** Những tín hiệu mới đạt được khi mức xem tăng từ `previous` lên `next`, để mỗi mốc chỉ ghi một lần. */
export function watchSignals(
  previous: number | null,
  next: number,
  duration: number,
): ('VIEW' | 'FINISH')[] {
  const interested = duration >= SKIP_FROM_SECONDS ? SKIP_UNDER : 0;
  const passed = (mark: number) => next >= mark && (previous === null || previous < mark);
  return [
    ...(passed(interested) ? (['VIEW'] as const) : []),
    ...(passed(FINISH_FROM) ? (['FINISH'] as const) : []),
  ];
}
