/**
 * Bước hiện tại của lượt kiểm định phía KTV (spec resale mục 4.1, 6.2). Luật thuần, dùng cho màn phiếu và màn Báo cáo.
 */
import type { Onsite, TechnicianInspection } from '@homecare/shared';

export type RepairStep =
  | 'report' // chưa nộp phiếu lần một
  | 'offer' // không đạt, được báo giá sửa một lần
  | 'waiting' // chờ người bán duyệt
  | 'declined' // người bán từ chối hoặc quá 15 phút
  | 'recheck' // đã duyệt, phải nộp phiếu kiểm lại
  | 'done'; // không còn việc gì với phiếu

// `canQuote` của server vẫn là true sau khi đã báo giá, nên phải xét báo giá trước.
export function repairStep(
  inspection: Pick<TechnicianInspection, 'report' | 'canQuote' | 'recheck'>,
  quote: Onsite['quote'],
): RepairStep {
  throw new Error('Chưa viết');
}

// Câu nói vì sao chưa gửi được báo cáo hoàn thành; null khi gửi được (offer, declined, done).
export function completionBlocker(step: RepairStep): string | null {
  throw new Error('Chưa viết');
}
