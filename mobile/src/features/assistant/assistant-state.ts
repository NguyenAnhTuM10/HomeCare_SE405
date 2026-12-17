import {
  ASSISTANT_DRAFT_TTL_MINUTES,
  type AssistantBookingDraft,
  type AssistantMessage,
  type AssistantServiceItem,
  type CreateBookingRequest,
} from '@homecare/shared';

/**
 * Logic thuần của màn trợ lý (HC-58), tách khỏi React để test bằng Jest.
 * Spec: docs/specs/mobile-assistant-chat.md.
 */

const MINUTE_MS = 60 * 1000;
const VIETNAM_OFFSET_MS = 7 * 60 * MINUTE_MS;

/** Gợi ý hiện khi hội thoại còn trống; bấm là gửi đúng câu này. */
export const ASSISTANT_SUGGESTIONS = [
  'Đặt vệ sinh máy lạnh sáng thứ 7 ở nhà',
  'Sửa máy giặt giá bao nhiêu?',
  'Lịch hẹn của tôi tới đâu rồi?',
] as const;

/** Cũ trước, theo `createdAt` rồi `id` (cùng thứ tự với server). */
function compareMessages(a: AssistantMessage, b: AssistantMessage): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Gộp trang tải về và tin vừa gửi, bỏ trùng theo id. Trả về danh sách cũ trước. */
export function mergeAssistantMessages(
  current: AssistantMessage[],
  incoming: AssistantMessage[],
): AssistantMessage[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort(compareMessages);
}

/** Câu gửi cho trợ lý khi khách bấm một dịch vụ trên thẻ. */
export function serviceRequestText(service: Pick<AssistantServiceItem, 'title'>): string {
  return `Tôi muốn đặt dịch vụ "${service.title}"`;
}

/** Hai mốc ISO có cùng thời điểm không (server có thể ghi `+07:00`, app ghi `Z`). */
export function sameInstant(a: string, b: string): boolean {
  return Date.parse(a) === Date.parse(b);
}

/** Ngày Việt Nam (`yyyy-mm-dd`) của một thời điểm, để mở bộ chọn giờ đúng ngày của lịch nháp. */
export function vietnamDayOf(instant: string): string {
  return new Date(Date.parse(instant) + VIETNAM_OFFSET_MS).toISOString().slice(0, 10);
}

/** Địa chỉ trên thẻ lịch nháp thành một dòng để hiển thị. */
export function draftAddressLine({
  line1,
  ward,
  district,
  city,
}: AssistantBookingDraft['address']) {
  return [line1, ward, district, city].filter(Boolean).join(', ');
}

/** Giờ kết thúc khi khách đổi giờ bắt đầu: giữ đúng thời lượng của lịch nháp. */
export function draftEnd(draft: AssistantBookingDraft, start: string): string {
  const duration = Date.parse(draft.scheduledEnd) - Date.parse(draft.scheduledStart);
  return new Date(Date.parse(start) + duration).toISOString();
}

/**
 * Số phút còn bấm Xác nhận được (làm tròn lên, không quá hạn 15 phút dù đồng hồ máy chậm hơn server);
 * 0 là đã hết hạn.
 */
export function draftMinutesLeft(draft: Pick<AssistantBookingDraft, 'expiresAt'>, now: number) {
  const left = Date.parse(draft.expiresAt) - now;
  return left > 0 ? Math.min(Math.ceil(left / MINUTE_MS), ASSISTANT_DRAFT_TTL_MINUTES) : 0;
}

export interface DraftConfirmation {
  body: CreateBookingRequest;
  key: string;
}

/**
 * Body và Idempotency-Key gửi `POST /bookings` khi khách bấm Xác nhận.
 * - Giữ giờ trợ lý đề xuất: gửi nguyên `draft.request`, khóa là `draft.id` (ADR-0010): bấm lại, kể cả sau khi
 *   mở lại app, vẫn ra đúng một lịch.
 * - Đổi giờ: chỉ thay `scheduledStart`; khóa gắn với giờ mới (`<draft.id>_<epoch ms>`) để cùng thẻ và cùng giờ
 *   vẫn ra một lịch, còn giờ khác không bị server coi là dùng lại khóa (`IDEMPOTENCY_KEY_REUSED`).
 * Giá không có trong body: server tính lại như khi khách tự đặt.
 */
export function draftConfirmation(
  draft: AssistantBookingDraft,
  scheduledStart?: string,
): DraftConfirmation {
  if (!scheduledStart || sameInstant(scheduledStart, draft.request.scheduledStart)) {
    return { body: draft.request, key: draft.id };
  }
  return {
    body: { ...draft.request, scheduledStart },
    key: `${draft.id}_${Date.parse(scheduledStart)}`,
  };
}

/** Phần của `ApiError` mà logic cần; `undefined` là lỗi không phải từ API (không đọc được phản hồi). */
export interface FailureInfo {
  status: number;
  code: string;
}

/**
 * Xác nhận lịch nháp thất bại: `uncertain` khi không biết server đã tạo lịch chưa (mất mạng, 5xx, request trước
 * cùng khóa còn đang chạy) thì chỉ cho thử lại đúng body và khóa cũ; `rejected` là bị từ chối hẳn.
 */
export function confirmFailureKind(failure: FailureInfo | undefined): 'uncertain' | 'rejected' {
  if (!failure || failure.status === 0 || failure.status >= 500) return 'uncertain';
  return failure.code === 'IDEMPOTENCY_IN_PROGRESS' ? 'uncertain' : 'rejected';
}

/**
 * Gửi tin thất bại. Lượt lỗi của trợ lý không lưu gì (assistant.md mục 3), nên `ASSISTANT_*` (503) là `rejected`:
 * trả nội dung về ô soạn để gửi lại. Mất mạng hoặc 5xx khác: không biết tin đã lưu chưa, tải lại trước khi gửi lại.
 * `NOT_FOUND`: hội thoại không còn, lần gửi sau mở hội thoại mới.
 */
export function sendFailureKind(
  failure: FailureInfo | undefined,
): 'conversation-gone' | 'uncertain' | 'rejected' {
  if (!failure) return 'uncertain';
  if (failure.code === 'NOT_FOUND') return 'conversation-gone';
  if (failure.code === 'ASSISTANT_UNAVAILABLE' || failure.code === 'ASSISTANT_NOT_CONFIGURED') {
    return 'rejected';
  }
  return failure.status === 0 || failure.status >= 500 ? 'uncertain' : 'rejected';
}
