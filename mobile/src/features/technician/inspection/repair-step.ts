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
  if (!inspection.report) return 'report';
  if (inspection.recheck) return 'done';
  if (quote) {
    if (quote.approved === null) return 'waiting';
    return quote.approved ? 'recheck' : 'declined';
  }
  // Chỉ máy không đạt mới có gì để sửa (mục 6.2), không chỉ dựa vào cờ của server.
  return inspection.canQuote && inspection.report.grade === 'FAILED' ? 'offer' : 'done';
}

// Câu nói vì sao chưa gửi được báo cáo hoàn thành; null khi gửi được (offer, declined, done).
export function completionBlocker(step: RepairStep): string | null {
  if (step === 'report') return 'Nộp phiếu kiểm định trước khi gửi báo cáo hoàn thành.';
  if (step === 'waiting') return 'Chờ người bán duyệt báo giá trước khi gửi báo cáo hoàn thành.';
  if (step === 'recheck') return 'Nộp phiếu kiểm lại trước khi gửi báo cáo hoàn thành.';
  return null;
}
