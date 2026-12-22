/**
 * Kiểm thử tầng dữ liệu HC-99 qua API giả.
 * Kiểm tra thứ tự tải ảnh và POST /disputes khi mất mạng.
 */
import { api } from '@/lib/api-client';
import { submitDispute } from './api';
import { nextAttempt } from './state';
jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('@/lib/api-client', () => ({ api: jest.fn() }), { virtual: true });
const call = jest.mocked(api);
afterEach(() => call.mockReset());

const input = { bookingId: 'b', kind: 'DAMAGE', description: 'Bàn bị nứt sau khi sửa' } as const;

// Mất phản hồi khi mở đơn không được tạo lại bộ khóa ảnh hay Idempotency-Key.
it('tải ảnh trước và thử lại nguyên yêu cầu', async () => {
  const uris = ['file:///a.jpg'];
  const attempt = nextAttempt(null, input, uris, () => 'key');
  call
    .mockResolvedValueOnce({ photoKey: 'a' })
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ id: 'done' });
  await expect(submitDispute(input, uris, attempt)).rejects.toThrow();
  await submitDispute(
    input,
    uris,
    nextAttempt(attempt, input, uris, () => 'other'),
  );
  expect(call).toHaveBeenCalledTimes(3);
  expect(call).toHaveBeenNthCalledWith(1, '/disputes/photos', {
    method: 'POST',
    body: expect.any(FormData),
  });
  // Server chỉ đọc trường multipart `photo`.
  expect((call.mock.calls[0][1]?.body as FormData).has('photo')).toBe(true);
  for (const index of [2, 3])
    expect(call).toHaveBeenNthCalledWith(index, '/disputes', {
      method: 'POST',
      body: { ...input, photoKeys: ['a'] },
      idempotencyKey: 'key',
    });
});

it('chỉ tải tiếp ảnh chưa thành công khi thử lại', async () => {
  const uris = ['file:///a.jpg', 'file:///b.jpg'];
  const attempt = nextAttempt(null, input, uris, () => 'key');
  call
    .mockResolvedValueOnce({ photoKey: 'a' })
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ photoKey: 'b' })
    .mockResolvedValueOnce({ id: 'done' });
  await expect(submitDispute(input, uris, attempt)).rejects.toThrow();
  await submitDispute(input, uris, attempt);
  expect(call.mock.calls.map(([path]) => path)).toEqual([
    '/disputes/photos',
    '/disputes/photos',
    '/disputes/photos',
    '/disputes',
  ]);
  expect(call).toHaveBeenLastCalledWith('/disputes', {
    method: 'POST',
    body: { ...input, photoKeys: ['a', 'b'] },
    idempotencyKey: 'key',
  });
});
