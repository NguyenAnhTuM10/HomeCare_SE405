/** Luật thuần của kiểm duyệt (docs/specs/community.md mục 5): trạng thái, ngưỡng tự ẩn và dấu hiệu tái phạm. */
import {
  COMMUNITY_REPORTS_TO_HOLD,
  CONTENT_FLAGS,
  type ContentFlag,
  type ModerationState,
} from '@homecare/shared';
import { flagText } from '../../../common/text/content-check';

export type Reviewed = { hiddenAt: Date | null; hiddenBy: string | null; reviewedAt: Date | null };

/** Ẩn mà chưa có tên admin là hệ thống đang giữ lại chờ duyệt. Mọi đường đọc chỉ cần lọc `hiddenAt`. */
export function moderationState(row: Pick<Reviewed, 'hiddenAt' | 'hiddenBy'>): ModerationState {
  if (!row.hiddenAt) return 'VISIBLE';
  return row.hiddenBy ? 'HIDDEN' : 'PENDING';
}

/** Admin đã xem rồi thì báo cáo thêm không tự ẩn nữa, để một nhóm không thể hùa nhau dìm bài hợp lệ. */
export function shouldHold(row: Reviewed, openReports: number): boolean {
  return !row.hiddenAt && !row.reviewedAt && openReports >= COMMUNITY_REPORTS_TO_HOLD;
}

const STRIKES_TO_REVIEW = 3;
export const STRIKE_WINDOW_MS = 30 * 86_400_000;
const SAME_BODY_MIN_LENGTH = 20;
const SAME_BODY_MAX = 2;

/** Thêm dấu hiệu chỉ thấy được khi nhìn lịch sử: bị admin ẩn nhiều lần, hoặc gửi đi gửi lại một đoạn dài. */
export function withHistory(
  flags: ContentFlag[],
  history: { strikes: number; sameBody: number; bodyLength: number },
): ContentFlag[] {
  const all = new Set(flags);
  // Câu ngắn như "Cảm ơn bạn" lặp lại là chuyện thường.
  if (history.bodyLength >= SAME_BODY_MIN_LENGTH && history.sameBody >= SAME_BODY_MAX)
    all.add('SPAM');
  if (history.strikes >= STRIKES_TO_REVIEW) all.add('REPEAT_OFFENDER');
  return [...all];
}

/** Lý do đọc được ngay sau chữ "Lý do:" trên app, trang admin và thông báo. */
export const holdReason = (flags: readonly ContentFlag[]) => `Có ${flagText(flags)}`;
export const REPORTED_REASON = 'Nhiều người báo cáo';

/** Cột trong database là chuỗi tự do nên bỏ các nhãn mà bản này không biết. */
export const knownFlags = (flags: readonly string[]) =>
  CONTENT_FLAGS.filter((flag) => flags.includes(flag));
