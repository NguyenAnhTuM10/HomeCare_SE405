/**
 * Kiểm thử nghiệp vụ chat HC-99 cho /support/tickets.
 * Mô phỏng tin đến trùng và sai thứ tự khi nối lại.
 */
import type { SupportMessage, SupportTicket } from '@homecare/shared';
import { mergeMessages, latestTicket, openTicket } from './state';

// Một tin có thể đến qua socket trước REST và xuất hiện lần nữa khi nối lại.
it('gộp đúng phòng và sắp xếp mới trước', () => {
  const first = {
    id: 'a',
    ticketId: 't',
    createdAt: '2026-12-18T00:00:00Z',
    body: 'Xin chào',
    senderKind: 'CUSTOMER',
  } satisfies SupportMessage;
  const second = { ...first, id: 'b', createdAt: '2026-12-18T00:00:01Z' };
  expect(
    mergeMessages([second], [first, second, { ...first, id: 'c', ticketId: 'other' }], 't'),
  ).toEqual([second, first]);
});

// Không trộn ticket chung với câu hỏi riêng của từng lịch.
it('chọn ticket mở đúng lịch và bỏ qua trạng thái cũ', () => {
  const current = { id: 'id', bookingId: 'b', status: 'IN_PROGRESS' } as SupportTicket;
  const general = { ...current, id: 'general', bookingId: null };
  const tickets: SupportTicket[] = [{ ...current, status: 'RESOLVED' }, general, current];
  expect(openTicket(tickets, 'b')).toBe(current);
  expect(openTicket(tickets)).toBe(general);
  expect(openTicket(tickets, 'x')).toBeUndefined();
  expect(latestTicket(current, { ...current, status: 'BOT' })).toBe(current);
});
