import type {
  AssistantConversation,
  AssistantConversationList,
  AssistantMessagePage,
  BookingDetail,
  CreateBookingRequest,
  SendAssistantMessageResponse,
  TechnicianAvailability,
  TechnicianAvailabilityQuery,
} from '@homecare/shared';
import { api } from '@/lib/api-client';

/** REST của trợ lý đặt lịch (HC-53, docs/specs/assistant.md mục 4.1). Chỉ vai trò khách. */
const conversationsPath = '/assistant/conversations';
const messagesPath = (conversationId: string) =>
  `${conversationsPath}/${encodeURIComponent(conversationId)}/messages`;

/** Số tin mỗi lần tải (server mặc định 30, tối đa 100). */
export const ASSISTANT_PAGE_SIZE = 30;

/** Hội thoại cập nhật gần nhất của khách; chưa có thì null. */
export async function latestConversation(): Promise<AssistantConversation | null> {
  const list = await api<AssistantConversationList>(`${conversationsPath}?limit=1`);
  return list.items[0] ?? null;
}

export function createConversation() {
  return api<AssistantConversation>(conversationsPath, { method: 'POST' });
}

/** Mới nhất trước; `before` là id tin cũ nhất đang có. */
export function listAssistantMessages(conversationId: string, before?: string) {
  const query = new URLSearchParams({ limit: String(ASSISTANT_PAGE_SIZE) });
  if (before) query.set('before', before);
  return api<AssistantMessagePage>(`${messagesPath(conversationId)}?${query}`);
}

/** Trả lời đồng bộ: có thể mất tới khoảng 45 giây khi model chậm. */
export function sendAssistantMessage(conversationId: string, text: string) {
  return api<SendAssistantMessageResponse>(messagesPath(conversationId), {
    method: 'POST',
    body: { text },
  });
}

/** Khung giờ khách đổi trên thẻ lịch nháp còn kỹ thuật viên không (cùng API màn đặt lịch dùng). */
export function checkAvailability({
  serviceId,
  area,
  scheduledStart,
}: TechnicianAvailabilityQuery) {
  const query = new URLSearchParams({ serviceId, area, scheduledStart });
  return api<TechnicianAvailability>(`/technician-availability?${query}`);
}

/** Xác nhận lịch nháp: chính `POST /bookings` của luồng đặt tay, bắt buộc có Idempotency-Key. */
export function confirmDraft(body: CreateBookingRequest, idempotencyKey: string) {
  return api<BookingDetail>('/bookings', { method: 'POST', body, idempotencyKey });
}
