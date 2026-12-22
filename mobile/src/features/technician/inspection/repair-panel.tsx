/**
 * Khối "Sửa trong lượt kiểm định" trên màn phiếu của KTV (spec resale mục 4.1, 6.2, 11).
 */
import type { Onsite } from '@homecare/shared';
import type { RepairStep } from './repair-step';

/**
 * Yêu cầu theo từng bước:
 * - `offer`: nút chính "Báo giá sửa" mở biểu mẫu báo giá dùng chung của `onsite-panel.tsx` với hạng mục đúng `category`;
 *   nút phụ "Không sửa được tại chỗ" gọi `onSkip`. Nói rõ chỉ được báo giá một lần.
 * - `waiting`: "Đang chờ người bán duyệt", số tiền và đồng hồ `useQuoteCountdown`. Về 0 thì ghi "Đã hết thời gian duyệt",
 *   chờ server xác nhận chứ không tự đổi bước.
 * - `declined`: "Người bán không duyệt sửa hoặc đã quá 15 phút. Chỉ thu phí kiểm định."
 * - `recheck`: "Người bán đã duyệt. Sửa xong thì kiểm lại các mục an toàn và vận hành." Biểu mẫu ở `RecheckForm`.
 * - `report`, `done`: không hiện gì.
 */
export function RepairPanel({
  bookingId,
  category,
  step,
  quote,
  disabled,
  onSent,
  onSkip,
}: {
  bookingId: string;
  category: 'WASHER' | 'FRIDGE';
  step: RepairStep;
  quote: Onsite['quote'];
  disabled: boolean;
  onSent: () => void;
  onSkip: () => void;
}) {
  return null;
}
