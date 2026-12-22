/**
 * Phiếu kiểm lại sau khi sửa: các mục an toàn, vận hành và ảnh sau sửa (spec resale mục 6.2).
 */
import type { TechnicianInspection } from '@homecare/shared';
import type { InspectionSubmission } from './report-api';

/**
 * Yêu cầu:
 * - Dùng `ChecklistGroup`, `Capture`; ảnh từ 1 tới `RECHECK_PHOTOS_MAX`, xóa từng ảnh được.
 * - Nháp lưu mỗi lần đổi, mở lại màn còn nguyên. Đổi nội dung thì dùng khóa nộp mới; thử lại cùng nội dung giữ khóa cũ và
 *   không tải lại ảnh đã tải.
 * - Nút "Nộp phiếu kiểm lại" khóa khi còn thiếu và nói rõ thiếu gì. Trước nút ghi "Không đạt thì tiền sửa không được tính".
 * - Nộp xong gọi `onSubmitted`; màn cha hiện kết luận và tổng tiền mới.
 */
export function RecheckForm({
  bookingId,
  ownerId,
  checklist,
  onSubmitted,
}: {
  bookingId: string;
  ownerId: string;
  checklist: TechnicianInspection['checklist'];
  onSubmitted: (result: InspectionSubmission) => void;
}) {
  return null;
}
