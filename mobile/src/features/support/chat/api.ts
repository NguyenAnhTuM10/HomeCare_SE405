/**
 * Tầng dữ liệu HC-99 cho /support/tickets.
 * Tìm đúng cuộc trò chuyện, tạo yêu cầu, gửi tin và chuyển nhân viên.
 */
import type {
  SupportTicket,
  SupportTicketPage,
  SupportMessage,
  SupportMessagePage,
  CreateSupportTicketInput,
} from '@homecare/shared';
import { api } from '@/lib/api-client';
import { openTicket } from './state';

const path = '/support/tickets';
const ticketPath = (id: string) => path + '/' + encodeURIComponent(id);
export async function findTicket(bookingId: string, signal?: AbortSignal) {
  // API không lọc theo lịch. Duyệt từ hoạt động mới nhất để tránh mở trùng
  // khi cuộc trò chuyện đang hoạt động nằm ở trang sau.
  let before: string | null = null;
  do {
    const page: SupportTicketPage = await api<SupportTicketPage>(
      path + '?limit=50' + (before ? '&before=' + encodeURIComponent(before) : ''),
      { signal },
    );
    const ticket = openTicket(page.items, bookingId);
    if (ticket) return ticket;
    before = page.nextCursor;
  } while (before);
  return null;
}
export function createTicket(message: string, bookingId: string) {
  const body: CreateSupportTicketInput = bookingId ? { message, bookingId } : { message };
  return api<SupportTicket>(path, { method: 'POST', body });
}
export const getTicket = (id: string) => api<SupportTicket>(ticketPath(id));
export const messages = (id: string, before?: string) =>
  api<SupportMessagePage>(
    ticketPath(id) + '/messages' + (before ? '?before=' + encodeURIComponent(before) : ''),
  );
export const sendMessage = (id: string, body: string) =>
  api<SupportMessage>(ticketPath(id) + '/messages', { method: 'POST', body: { body } });
export const handoff = (id: string) =>
  api<SupportTicket>(ticketPath(id) + '/handoff', { method: 'POST' });
