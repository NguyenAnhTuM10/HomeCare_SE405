/** Nhãn loại bài và giờ đăng dùng chung cho các màn Cộng đồng (spec §1–3). */
import type { CommunityTopic } from '@homecare/shared';

export const topicLabels: Record<CommunityTopic, string> = {
  TIP: 'Cẩm nang',
  HOME_TOUR: 'Khoe nhà',
  DAILY: 'Chuyện nhà',
  QUESTION: 'Hỏi đáp',
  BEFORE_AFTER: 'Trước và sau',
};

/** Gợi ý trong ô viết, để người đăng biết loại bài này nói về gì. */
export const topicHints: Record<CommunityTopic, string> = {
  TIP: 'Chia sẻ cách làm, từng bước càng rõ càng tốt',
  HOME_TOUR: 'Khoe góc nhà bạn thích nhất',
  DAILY: 'Hôm nay ở nhà có chuyện gì vui?',
  QUESTION: 'Bạn đang bí chỗ nào? Hỏi mọi người nhé',
  BEFORE_AFTER: 'Trước đó thế nào, giờ ra sao?',
};

/** Viết ngắn như mạng xã hội ("3 giờ") để vừa một dòng cạnh loại bài. */
export function relativeTime(date: string) {
  const minutes = Math.floor((Date.now() - Date.parse(date)) / 60_000);
  if (minutes < 1) return 'Vừa xong';
  if (minutes < 60) return `${minutes} phút`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} giờ`;
  return `${Math.floor(minutes / 1440)} ngày`;
}
