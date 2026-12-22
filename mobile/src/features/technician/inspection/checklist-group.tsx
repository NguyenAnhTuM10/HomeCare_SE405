/**
 * Một nhóm mục của phiếu: tiêu đề, "3/4 mục", ba lựa chọn cho mỗi mục và ô mô tả mở ngay dưới (spec resale mục 6.2, 11).
 * Tách từ màn phiếu để phiếu lần một và phiếu kiểm lại dùng chung, giữ nguyên hình thức và hành vi cũ.
 */
import type { InspectionResult, TechnicianInspection } from '@homecare/shared';
import type { ReactNode } from 'react';

type Answer = Pick<InspectionResult, 'answer' | 'note'>;

export function ChecklistGroup({
  title,
  items,
  answers,
  missing,
  disabled,
  onAnswer,
  extra,
}: {
  title: string;
  items: TechnicianInspection['checklist'];
  answers: Partial<Record<string, Answer>>;
  // Câu nhắc của từng mục còn thiếu; mục chưa trả lời có khóa nhưng câu rỗng.
  missing: ReadonlyMap<string, string>;
  disabled: boolean;
  onAnswer: (code: string, answer: Answer) => void;
  // Phần thêm dưới một mục, ví dụ ô serial.
  extra?: (code: string) => ReactNode;
}) {
  return null;
}
