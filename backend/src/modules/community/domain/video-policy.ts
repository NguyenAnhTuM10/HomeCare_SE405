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
