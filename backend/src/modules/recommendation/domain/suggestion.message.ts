import type { RecommendationItem, RecommendationReason } from '@homecare/shared';

const VIETNAM_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;
const SUGGESTION_START_HOUR = 8;
const SUGGESTION_END_HOUR = 20;

/** HC-48: chỉ push gợi ý khi có lý do thật (thiết bị, nhắc, lịch sử, khu vực, thời tiết), không push fallback POPULAR. */
export function hasMeaningfulTrigger(item: RecommendationItem): boolean {
  return item.reasons.some((reason) => reason.code !== 'POPULAR');
}

const CONTEXT_CODES: RecommendationReason['code'][] = [
  'WEATHER_HOT',
  'WEATHER_RAIN',
  'NEARBY_TECHNICIANS',
  'AREA_TREND',
  'REMINDER_DUE',
];

/**
 * Dựng nội dung push từ chính các lý do đã tính (chứa số liệu thật tại thời điểm gửi: nhiệt độ,
 * số ngày quá hạn, số kỹ thuật viên). Giữ tối đa 3 câu: lý do chính, rồi lý do bối cảnh (thời
 * tiết, thợ gần, xu hướng khu vực). Không tự bịa khoảng cách hay con số nào khác.
 */
export function buildSuggestionMessage(item: RecommendationItem): string {
  const meaningful = item.reasons.filter((reason) => reason.code !== 'POPULAR');
  if (meaningful.length === 0) {
    return `Dịch vụ "${item.service.title}" được nhiều khách HomeCare lựa chọn.`;
  }
  const picked: RecommendationReason[] = [meaningful[0]!];
  for (const code of CONTEXT_CODES) {
    if (picked.length >= 3) break;
    const reason = meaningful.find((item) => item.code === code);
    if (reason && !picked.includes(reason)) picked.push(reason);
  }
  return `${picked.map((reason) => reason.text).join(' ')} Đặt "${item.service.title}" ngay nếu bạn cần.`;
}

/** HC-48: khóa giới hạn tần suất và dedupe theo ngày giờ Việt Nam (UTC+7, không đổi giờ mùa hè). */
export function vietnamDay(date: Date): string {
  return new Date(date.getTime() + VIETNAM_UTC_OFFSET_MS).toISOString().slice(0, 10);
}

export function isSuggestionHour(date: Date): boolean {
  // Đọc giờ UTC sau khi cộng độ lệch để kết quả không phụ thuộc múi giờ máy chủ.
  const hour = new Date(date.getTime() + VIETNAM_UTC_OFFSET_MS).getUTCHours();
  return hour >= SUGGESTION_START_HOUR && hour < SUGGESTION_END_HOUR;
}
