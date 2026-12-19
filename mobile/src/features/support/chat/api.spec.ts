/**
 * Kiểm thử tầng dữ liệu HC-99 qua /support/tickets giả.
 * Bảo đảm tìm hết trang và chỉ gửi dữ liệu khách nhập.
 */
import { api } from '@/lib/api-client';
import { createTicket, findTicket, handoff, sendMessage } from './api';
jest.mock('@/lib/api-client', () => ({ api: jest.fn() }), { virtual: true });
const call = jest.mocked(api);
beforeEach(() => call.mockReset());

// Lần thử lại phải tìm thấy cả ticket của lịch nằm sau trang đầu.
it('tìm theo lịch qua nhiều trang', async () => {
  const ticket = { id: 't', bookingId: 'b', status: 'BOT' };
  call
    .mockResolvedValueOnce({ items: [{ ...ticket, bookingId: null }], nextCursor: 'older' })
    .mockResolvedValueOnce({ items: [ticket], nextCursor: null });
  await expect(findTicket('b')).resolves.toEqual(ticket);
  expect(call).toHaveBeenLastCalledWith(
    '/support/tickets?limit=50&before=older',
    expect.anything(),
  );
});

// Ticket chung không truyền bookingId rỗng, handoff không tự đặt trạng thái.
it('gửi đúng hợp đồng tạo, nhắn và gặp nhân viên', async () => {
  await createTicket('Chào', '');
  await createTicket('Chào', 'b');
  await sendMessage('t', 'Giúp tôi');
  await handoff('t');
  expect(call.mock.calls).toEqual([
    ['/support/tickets', { method: 'POST', body: { message: 'Chào' } }],
    ['/support/tickets', { method: 'POST', body: { message: 'Chào', bookingId: 'b' } }],
    ['/support/tickets/t/messages', { method: 'POST', body: { body: 'Giúp tôi' } }],
    ['/support/tickets/t/handoff', { method: 'POST' }],
  ]);
});
