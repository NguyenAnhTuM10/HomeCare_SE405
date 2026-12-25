/**
 * Luật hiển thị thẻ báo giá của khách (HC-102, spec resale mục 6.2). Không import React.
 * Báo giá sửa chữa thường không có `expiresInSec`, `voided`; mọi chữ và số của nó phải giữ nguyên như trước.
 */
import type { RepairEstimate } from '@homecare/shared';

export type QuoteView = {
  status: string;
  // Được bấm Duyệt hoặc Từ chối.
  canDecide: boolean;
  totalLabel: string;
  total: number;
  // Hai câu phải đọc trước khi duyệt, chỉ ở báo giá trong lượt kiểm định đang chờ.
  notes: string[];
};

export const inspectionQuoteNotes = [
  'Sửa mà vẫn không đạt thì bạn không phải trả tiền sửa.',
  'Tiền sửa trong lượt kiểm định không kèm bảo hành làm lại 7 ngày.',
];

/**
 * `active`: lịch còn ở bước duyệt được. `left`: giây còn lại, null khi không có hạn.
 * - Chờ duyệt, còn hạn: "Chờ bạn duyệt", total là tổng nếu duyệt ("Tổng nếu duyệt").
 * - Chờ duyệt mà lịch hết active hoặc `left` về 0: "Đã hết hiệu lực", không cho bấm.
 * - Đã duyệt: "Đã duyệt", "Tổng sau khi duyệt". Đã từ chối: "Đã từ chối", "Tổng giữ nguyên", total trừ tiền sửa.
 * - Báo giá trong lượt kiểm định (có `voided`): nói rõ tổng chưa gồm phí đăng tin, vì máy đạt mới thu (mục 6.4). Thiếu câu
 *   này thì thẻ ghi 465.000đ cạnh tổng lịch 475.000đ mà không ai hiểu vì sao.
 * - `voided`: "Sửa chưa đạt, không tính tiền", "Tổng giữ nguyên", total trừ tiền sửa.
 */
export function quoteView(quote: RepairEstimate, active: boolean, left: number | null): QuoteView {
  const feeNote = quote.voided === undefined ? '' : ', chưa gồm phí đăng tin';
  // Mục 6.2: kiểm lại không đạt thì loại tiền sửa kể cả khi khách đã duyệt.
  if (quote.voided || quote.approved === false) {
    return {
      status: quote.voided ? 'Sửa chưa đạt, không tính tiền' : 'Đã từ chối',
      canDecide: false,
      totalLabel: 'Tổng giữ nguyên',
      total: quote.total - quote.amount,
      notes: [],
    };
  }
  if (quote.approved === true) {
    return {
      status: 'Đã duyệt',
      canDecide: false,
      totalLabel: 'Tổng sau khi duyệt' + feeNote,
      total: quote.total,
      notes: [],
    };
  }

  const canDecide = active && (left === null || left > 0);
  return {
    status: canDecide ? 'Chờ bạn duyệt' : 'Đã hết hiệu lực',
    canDecide,
    totalLabel: 'Tổng nếu duyệt' + feeNote,
    total: quote.total,
    notes: canDecide && left !== null ? inspectionQuoteNotes : [],
  };
}
