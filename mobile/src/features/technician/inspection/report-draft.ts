// Lớp biểu mẫu KTV giữ nháp trong bộ nhớ theo tài khoản và công việc.
// Màn phiếu gọi bộ kiểm tra và đóng gói câu trả lời theo spec resale §6.2.
import {
  submitInspectionReportSchema,
  type InspectionAnswer,
  type InspectionResult,
  type TechnicianInspection,
} from '@homecare/shared';

type Checklist = TechnicianInspection['checklist'];
type DraftAnswer = Pick<InspectionResult, 'answer' | 'note'>;

export type InspectionDraft = {
  answers: Partial<Record<string, DraftAnswer>>;
  serial: string;
  labelPhotoUri: string;
};

export const serialCode = 'identity.serial';

const groups = [
  ['identity.', 'Nhận dạng thiết bị'],
  ['safety.', 'An toàn'],
  ['operation.', 'Vận hành'],
  ['condition.', 'Tình trạng bên ngoài'],
  ['papers.', 'Giấy tờ'],
] as const;

// §6.2: mã mục xác định nhóm, thứ tự hiển thị theo mẫu đã chốt khi đặt.
export function groupInspectionItems(items: Checklist) {
  return groups.map(([prefix, title]) => ({
    prefix,
    title,
    items: items
      .filter(({ code }) => code.startsWith(prefix))
      .sort((a, b) => a.sortOrder - b.sortOrder),
  }));
}

const drafts = new Map<string, InspectionDraft>();
const skippedRepairs = new Set<string>();
const recheckTotals = new Map<string, number>();

function draftKey(ownerId: string, bookingId: string) {
  return ownerId + ':' + bookingId;
}

export function getInspectionDraft(ownerId: string, bookingId: string): InspectionDraft {
  return drafts.get(draftKey(ownerId, bookingId)) ?? { answers: {}, serial: '', labelPhotoUri: '' };
}

export function saveInspectionDraft(ownerId: string, bookingId: string, draft: InspectionDraft) {
  drafts.set(draftKey(ownerId, bookingId), draft);
}

export function clearInspectionDraft(ownerId: string, bookingId: string) {
  drafts.delete(draftKey(ownerId, bookingId));
}

export function clearInspectionDrafts() {
  drafts.clear();
  skippedRepairs.clear();
  recheckTotals.clear();
}

// §6.2: bỏ qua sửa chỉ là lựa chọn trên app; báo giá từ server luôn được ưu tiên.
export function skippedInspectionRepair(ownerId: string, bookingId: string): boolean {
  return skippedRepairs.has(draftKey(ownerId, bookingId));
}

export function skipInspectionRepair(ownerId: string, bookingId: string): void {
  skippedRepairs.add(draftKey(ownerId, bookingId));
}

// §6.2: GET phiếu không có tổng tiền, giữ số server vừa trả trong phiên để mở lại màn.
export function getRecheckTotal(ownerId: string, bookingId: string): number | undefined {
  return recheckTotals.get(draftKey(ownerId, bookingId));
}

export function saveRecheckTotal(ownerId: string, bookingId: string, total: number): void {
  recheckTotals.set(draftKey(ownerId, bookingId), total);
}

// §6.2: mọi lỗi cần mô tả. Riêng mục giấy tờ được bỏ lý do nếu chưa kiểm được.
export function inspectionNoteLabel(code: string, answer: InspectionAnswer) {
  if (answer === 'DEFECT') return 'Mô tả lỗi';
  if (answer === 'NOT_TESTED' && !code.startsWith('papers.')) return 'Lý do chưa kiểm được';
  return null;
}

// §6.2: xác định phần còn thiếu để đánh dấu ngay trên mục và tính tiến độ nhóm.
export function inspectionItemState(
  code: string,
  draft: InspectionDraft,
): 'answer' | 'description' | 'reason' | 'serial' | null {
  const entry = draft.answers[code];
  if (!entry) return 'answer';
  if (inspectionNoteLabel(code, entry.answer) && !entry.note?.trim()) {
    return entry.answer === 'DEFECT' ? 'description' : 'reason';
  }
  if (code === serialCode && entry.answer === 'OK' && !draft.serial.trim()) return 'serial';
  return null;
}

export function reportBlocker(items: Checklist, draft: InspectionDraft): string | null {
  const missing = [];
  // §6.2: cả mục không ảnh hưởng xếp loại vẫn phải có một câu trả lời.
  for (const { code, label } of items) {
    const entry = draft.answers[code];
    if (!entry) {
      missing.push('câu trả lời cho “' + label + '”');
      continue;
    }
    const noteLabel = inspectionNoteLabel(code, entry.answer);
    if (noteLabel && !entry.note?.trim())
      missing.push(noteLabel.toLowerCase() + ' cho “' + label + '”');
  }
  if (draft.answers[serialCode]?.answer === 'OK' && !draft.serial.trim()) missing.push('serial');
  if (!draft.labelPhotoUri) missing.push('ảnh nhãn máy');
  if (items.length === 0) return 'Mẫu phiếu chưa có mục kiểm tra.';
  return missing.length ? 'Còn thiếu: ' + missing.join(', ') + '.' : null;
}

export function buildInspectionReport(
  items: Checklist,
  draft: InspectionDraft,
  labelPhotoKey: string,
) {
  // §6.2: lấy mã theo mẫu đã chốt, bỏ ghi chú cũ và serial nếu đáp án đã đổi.
  return submitInspectionReportSchema.parse({
    results: items.map(({ code }) => {
      const entry = draft.answers[code];
      if (!entry) throw new Error('Vui lòng trả lời đủ các mục kiểm định.');
      const note = inspectionNoteLabel(code, entry.answer) ? entry.note?.trim() : undefined;
      return { code, answer: entry.answer, ...(note ? { note } : {}) };
    }),
    ...(draft.answers[serialCode]?.answer === 'OK' ? { serial: draft.serial.trim() } : {}),
    labelPhotoKey,
  });
}
