/**
 * Nháp và dữ liệu nộp của phiếu kiểm lại sau khi sửa (spec resale mục 6.2).
 * Giữ nháp trong bộ nhớ theo tài khoản và lịch, cùng cách với `report-draft.ts`.
 */
import type {
  InspectionResult,
  RecheckInspectionInput,
  TechnicianInspection,
} from '@homecare/shared';

type Checklist = TechnicianInspection['checklist'];

export type RecheckDraft = {
  answers: Partial<Record<string, Pick<InspectionResult, 'answer' | 'note'>>>;
  photoUris: string[];
};

// Chỉ các mục `safety.` và `operation.`, theo thứ tự của mẫu. Đây đúng là tập mục server đòi.
export function recheckItems(checklist: Checklist): Checklist {
  throw new Error('Chưa viết');
}

export function getRecheckDraft(ownerId: string, bookingId: string): RecheckDraft {
  throw new Error('Chưa viết');
}

export function saveRecheckDraft(ownerId: string, bookingId: string, draft: RecheckDraft): void {
  throw new Error('Chưa viết');
}

export function clearRecheckDraft(ownerId: string, bookingId: string): void {
  throw new Error('Chưa viết');
}

// Gọi khi phiên đăng nhập kết thúc.
export function clearRecheckDrafts(): void {
  throw new Error('Chưa viết');
}

// "Còn thiếu: …" gồm câu trả lời, mô tả lỗi, lý do chưa kiểm được và ảnh sau sửa; null là nộp được.
export function recheckBlocker(items: Checklist, draft: RecheckDraft): string | null {
  throw new Error('Chưa viết');
}

// Bỏ ghi chú cũ khi đáp án đã đổi sang Đạt; kiểm bằng `recheckInspectionSchema`.
export function buildRecheck(
  items: Checklist,
  draft: RecheckDraft,
  photoKeys: string[],
): RecheckInspectionInput {
  throw new Error('Chưa viết');
}
