/** Nhãn loại bài, nhóm dịch vụ và giờ đăng dùng chung cho các màn Cộng đồng (spec §1–3). */
import type { CommunityServiceDomain, CommunityTopic } from '@homecare/shared';

export const topicLabels: Record<CommunityTopic, string> = {
  TIP: 'Mẹo hay',
  QUESTION: 'Hỏi đáp',
  BEFORE_AFTER: 'Trước và sau',
};

export const serviceLabels: Record<CommunityServiceDomain, string> = {
  CLEANING: 'Vệ sinh',
  REPAIR: 'Sửa chữa',
  APPLIANCE: 'Chăm sóc thiết bị',
};

export function relativeTime(date: string) {
  const minutes = Math.floor((Date.now() - Date.parse(date)) / 60_000);
  if (minutes < 1) return 'Vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} giờ trước`;
  return `${Math.floor(minutes / 1440)} ngày trước`;
}
