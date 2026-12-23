/**
 * Hạn duyệt báo giá trong lượt kiểm định (spec resale §6.2). Một công thức cho lệnh duyệt, job hết hạn và đồng hồ
 * trên app. App nhận số giây còn lại chứ không nhận mốc giờ, vì giờ trên máy có thể lệch với server.
 */
import { INSPECTION_QUOTE_TTL_MIN } from '@homecare/shared';

// Làm tròn lên để đồng hồ về 0 đúng lúc server coi là hết hạn, không sớm hơn.
export function quoteSecondsLeft(createdAt: Date, now: Date): number {
  const deadline = createdAt.getTime() + INSPECTION_QUOTE_TTL_MIN * 60_000;
  return Math.max(0, Math.ceil((deadline - now.getTime()) / 1000));
}

export const isQuoteExpired = (createdAt: Date, now: Date) =>
  quoteSecondsLeft(createdAt, now) === 0;
