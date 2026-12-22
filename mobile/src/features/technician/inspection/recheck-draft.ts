/**
 * Nháp và dữ liệu nộp của phiếu kiểm lại sau khi sửa (spec resale mục 6.2).
 * Giữ nháp trong bộ nhớ theo tài khoản và lịch, cùng cách với `report-draft.ts`.
 */
import {
  RECHECK_PHOTOS_MAX,
  recheckInspectionSchema,
  type InspectionResult,
  type RecheckInspectionInput,
  type TechnicianInspection,
} from '@homecare/shared';

import { inspectionNoteLabel } from './report-draft';

type Checklist = TechnicianInspection['checklist'];

export type RecheckDraft = {
  answers: Partial<Record<string, Pick<InspectionResult, 'answer' | 'note'>>>;
  photoUris: string[];
};

const drafts = new Map<string, RecheckDraft>();

function draftKey(ownerId: string, bookingId: string) {
  return ownerId + ':' + bookingId;
}

// Chỉ các mục `safety.` và `operation.`, theo thứ tự của mẫu. Đây đúng là tập mục server đòi.
export function recheckItems(checklist: Checklist): Checklist {
  return checklist
    .filter(({ code }) => code.startsWith('safety.') || code.startsWith('operation.'))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export function getRecheckDraft(ownerId: string, bookingId: string): RecheckDraft {
  return drafts.get(draftKey(ownerId, bookingId)) ?? { answers: {}, photoUris: [] };
}

export function saveRecheckDraft(ownerId: string, bookingId: string, draft: RecheckDraft): void {
  drafts.set(draftKey(ownerId, bookingId), draft);
}

export function clearRecheckDraft(ownerId: string, bookingId: string): void {
  drafts.delete(draftKey(ownerId, bookingId));
}

// Gọi khi phiên đăng nhập kết thúc.
export function clearRecheckDrafts(): void {
  drafts.clear();
}

// "Còn thiếu: …" gồm câu trả lời, mô tả lỗi, lý do chưa kiểm được và ảnh sau sửa; null là nộp được.
export function recheckBlocker(items: Checklist, draft: RecheckDraft): string | null {
  if (!items.length) return 'Mẫu phiếu chưa có mục kiểm tra.';
  const missing = [];
  for (const { code, label } of items) {
    const entry = draft.answers[code];
    const noteLabel = entry && inspectionNoteLabel(code, entry.answer);
    if (!entry) missing.push('câu trả lời cho “' + label + '”');
    else if (noteLabel && !entry.note?.trim()) {
      missing.push(noteLabel.toLowerCase() + ' cho “' + label + '”');
    }
  }
  if (!draft.photoUris.length) missing.push('ảnh sau sửa');
  if (missing.length) return 'Còn thiếu: ' + missing.join(', ') + '.';
  if (draft.photoUris.length > RECHECK_PHOTOS_MAX) {
    return 'Chỉ được thêm tối đa ' + RECHECK_PHOTOS_MAX + ' ảnh sau sửa.';
  }
  return null;
}

// Bỏ ghi chú cũ khi đáp án đã đổi sang Đạt; kiểm bằng `recheckInspectionSchema`.
export function buildRecheck(
  items: Checklist,
  draft: RecheckDraft,
  photoKeys: string[],
): RecheckInspectionInput {
  return recheckInspectionSchema.parse({
    results: items.map(({ code }) => {
      const entry = draft.answers[code];
      if (!entry) throw new Error('Vui lòng trả lời đủ các mục kiểm định.');
      const noteLabel = inspectionNoteLabel(code, entry.answer);
      const note = noteLabel ? entry.note?.trim() : undefined;
      if (noteLabel && !note) throw new Error(noteLabel + '.');
      return { code, answer: entry.answer, ...(note ? { note } : {}) };
    }),
    photoKeys,
  });
}
