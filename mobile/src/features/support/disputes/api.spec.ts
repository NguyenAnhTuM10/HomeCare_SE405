/**
 * Kiểm thử tầng dữ liệu HC-99 qua API giả.
 * Kiểm tra thứ tự PUT ảnh và POST /disputes khi mất mạng.
 */
import { api } from '@/lib/api-client';
import { submitDispute } from './api';
import { nextAttempt } from './state';
jest.mock('@/lib/api-client', () => ({ api: jest.fn() }), { virtual: true });
const call = jest.mocked(api);
afterEach(() => {
  jest.restoreAllMocks();
  call.mockReset();
});

// Mất phản hồi khi mở đơn không được tạo lại bộ khóa ảnh hay Idempotency-Key.
it('tải JPEG trước và thử lại nguyên yêu cầu', async () => {
  const input = { bookingId: 'b', kind: 'DAMAGE', description: 'Bàn bị nứt sau khi sửa' } as const;
  const uris = ['file:///a.jpg'];
  const attempt = nextAttempt(null, input, uris, () => 'key');
  const blob = new Blob(['jpeg']);
  const fetchMock = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce({ blob: async () => blob } as Response)
    .mockResolvedValueOnce({ ok: true } as Response);
  call
    .mockResolvedValueOnce({ photoKey: 'a', uploadUrl: 'https://storage/a' })
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ id: 'done' });
  await expect(submitDispute(input, uris, attempt)).rejects.toThrow();
  await submitDispute(
    input,
    uris,
    nextAttempt(attempt, input, uris, () => 'other'),
  );
  expect(fetchMock).toHaveBeenNthCalledWith(2, 'https://storage/a', {
    method: 'PUT',
    headers: { 'Content-Type': 'image/jpeg' },
    body: blob,
  });
  expect(fetchMock.mock.invocationCallOrder[1]).toBeLessThan(call.mock.invocationCallOrder[1]);
  expect(call).toHaveBeenCalledTimes(3);
  expect(call).toHaveBeenNthCalledWith(1, '/disputes/photos', { method: 'POST' });
  for (const index of [2, 3])
    expect(call).toHaveBeenNthCalledWith(index, '/disputes', {
      method: 'POST',
      body: { ...input, photoKeys: ['a'] },
      idempotencyKey: 'key',
    });
});
