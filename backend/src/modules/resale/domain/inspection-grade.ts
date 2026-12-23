/**
 * Layer domain (module resale): chấm phiếu kiểm định, thuần logic, không đụng DB.
 * Luật ở docs/specs/resale.md mục 6.2. Service nộp phiếu gọi assert rồi grade; KTV không gửi kết luận.
 */
import type { InspectionGrade, InspectionResult } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';

// §6.2: hạn phiếu tính từ lần nộp cuối cùng.
export const REPORT_TTL_MS = 30 * 86_400_000;

// Nhóm mục suy ra từ tiền tố mã (identity., safety., operation., condition., papers.).
const inGroup = (code: string, group: string) => code.startsWith(`${group}.`);

const invalid = (message: string): never => {
  throw new AppException('VALIDATION_FAILED', message, 400);
};

// Phiếu phải trả lời đúng một lần cho mỗi mục của mẫu đã chốt lúc đặt: thiếu hoặc thừa đều từ chối.
export function assertInspectionResults(
  template: { code: string }[],
  results: InspectionResult[],
): void {
  const pending = new Set(template.map(({ code }) => code));
  for (const { code, answer, note } of results) {
    // delete trả false khi mã không có trong mẫu hoặc đã trả lời trước đó.
    if (!pending.delete(code)) invalid(`Mục kiểm không hợp lệ hoặc bị trùng: ${code}`);
    // Lỗi phải mô tả; chưa kiểm được phải nêu lý do, trừ giấy tờ.
    const needsNote = answer === 'DEFECT' || (answer === 'NOT_TESTED' && !inGroup(code, 'papers'));
    if (needsNote && !note?.trim()) invalid(`Vui lòng ghi mô tả hoặc lý do cho mục: ${code}`);
  }
  if (pending.size > 0) invalid(`Còn mục chưa trả lời: ${[...pending].join(', ')}`);
}

// Xét từ trên xuống theo bảng 6.2, khớp dòng nào lấy dòng đó; thứ tự là một phần của luật.
export function gradeInspection(results: InspectionResult[]): InspectionGrade {
  const scored = results.filter(({ code }) => !inGroup(code, 'papers'));
  const hasDefect = (group: string) =>
    scored.some(({ code, answer }) => answer === 'DEFECT' && inGroup(code, group));

  // Chưa xác định được đúng máy thì không kết luận gì khác.
  if (scored.some(({ code, answer }) => answer !== 'OK' && inGroup(code, 'identity')))
    return 'INCONCLUSIVE';
  // Lỗi an toàn hoặc vận hành thắng mục chưa thử (máy rò điện thì không chạy thử được).
  if (hasDefect('safety') || hasDefect('operation')) return 'FAILED';
  if (scored.some(({ answer }) => answer === 'NOT_TESTED')) return 'INCONCLUSIVE';
  if (hasDefect('condition')) return 'FAIR';
  return 'GOOD';
}

// Chỉ máy chạy tốt mới được đăng; vết xước hiện trên tin.
export function canPublish(grade: InspectionGrade): boolean {
  return grade === 'GOOD' || grade === 'FAIR';
}
