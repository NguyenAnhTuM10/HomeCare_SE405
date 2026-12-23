/**
 * Layer domain: ghép kết quả kiểm lại vào phiếu lần một (spec §6.2), hàm thuần.
 * Dùng lại đúng `assertInspectionResults` và `gradeInspection`, không có bảng chấm thứ hai.
 */
import type { InspectionResult } from '@homecare/shared';
import { assertInspectionResults } from './inspection-grade';

// Các mục phải làm lại sau khi sửa: an toàn và vận hành.
export function isRecheckItem(code: string): boolean {
  return code.startsWith('safety.') || code.startsWith('operation.');
}

// Trả lời đủ và chỉ các mục phải làm lại của mẫu đã chốt; thiếu, thừa, trùng hoặc thiếu mô tả đều bị từ chối.
export function assertRecheckResults(
  template: { code: string }[],
  results: InspectionResult[],
): void {
  assertInspectionResults(
    template.filter(({ code }) => isRecheckItem(code)),
    results,
  );
}

// Mục kiểm lại thay mục cũ cùng mã, giữ thứ tự của lần một; vết xước và nhận dạng máy không đổi.
export function mergeRecheck(
  first: InspectionResult[],
  second: InspectionResult[],
): InspectionResult[] {
  const replacements = new Map(second.map((result) => [result.code, result]));
  return first.map((result) =>
    isRecheckItem(result.code) ? (replacements.get(result.code) ?? result) : result,
  );
}
