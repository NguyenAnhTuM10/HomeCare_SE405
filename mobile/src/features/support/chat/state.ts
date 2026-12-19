/**
 * Tầng nghiệp vụ HC-99 cho /support/tickets.
 * Đồng bộ dữ liệu REST và sự kiện của phòng ticket.
 */
import type { SupportMessage, SupportTicket, SupportTicketStatus } from '@homecare/shared';

export function openTicket(items: SupportTicket[], bookingId?: string) {
  return items.find(
    (ticket) => ticket.bookingId === (bookingId || null) && ticket.status !== 'RESOLVED',
  );
}

// Tin gửi qua REST cũng được phát lại trên socket. Khử trùng theo id và giữ
// thứ tự mới trước như API, kể cả hai tin có cùng thời điểm.
export function mergeMessages(previous: SupportMessage[], incoming: SupportMessage[], id: string) {
  const byId = new Map(previous.map((message) => [message.id, message]));
  for (const message of incoming) if (message.ticketId === id) byId.set(message.id, message);
  return [...byId.values()].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
  );
}

const order: SupportTicketStatus[] = ['BOT', 'WAITING_STAFF', 'IN_PROGRESS', 'RESOLVED'];
// Không để phản hồi REST chậm đưa ticket đã chuyển nhân viên về lại bot.
export function latestTicket(current: SupportTicket, next: SupportTicket) {
  return next.id === current.id && order.indexOf(next.status) >= order.indexOf(current.status)
    ? next
    : current;
}
