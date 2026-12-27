/**
 * Layer domain (HC-124): đánh giá nào của khách khiến hệ thống tự mở ticket hỗ trợ, và nội dung tin đầu tiên.
 * Hàm thuần, không đụng DB. Luật: docs/specs/support.md mục 3.1.
 */
import { customerReviewChecklist, type BookingReview } from '@homecare/shared';

const LOW_STARS = 2;

/** Tin đầu tiên của ticket, khách và nhân viên cùng đọc. `null` khi đánh giá không cần mở ticket. */
export function reviewTicketMessage(
  bookingCode: string,
  { stars, details, comment }: BookingReview,
): string | null {
  const failed = customerReviewChecklist.filter(({ id }) => details?.checklist[id] === false);
  if (stars > LOW_STARS && failed.length === 0) return null;

  const lines = [`Bạn đã đánh giá ${stars} sao cho lịch ${bookingCode}.`];
  if (failed.length > 0) {
    lines.push(`Không đạt: ${failed.map(({ label }) => `"${label}"`).join(', ')}`);
  }
  if (comment) lines.push(`Nhận xét của bạn: "${comment}"`);
  lines.push('Nhân viên HomeCare sẽ xem và phản hồi tại đây.');
  return lines.join('\n');
}
