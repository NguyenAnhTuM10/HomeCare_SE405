/**
 * Kiểm thử giao tiếp đặt kiểm định của người bán (spec mục 4.1 và 6.4).
 * Kiểm tra nội dung và khóa gửi qua API client khi mất phản hồi.
 */
import { api } from '../../lib/api-client';
import { makeInspectionRequest, sendInspectionRequest } from './resale-api';

jest.mock('../../lib/api-client', () => ({ api: jest.fn() }));

it('gửi lại lịch kiểm định với cùng body và Idempotency-Key sau lỗi mạng', async () => {
  const apiMock = jest.mocked(api);
  const bookingId = '0196cc21-79e3-7123-8123-000000000001';
  apiMock.mockRejectedValueOnce(new Error('mất mạng')).mockResolvedValueOnce({ bookingId });
  const body = { addressId: bookingId, scheduledStart: '2099-01-01T08:00:00.000Z' };
  const createKey = jest.fn(() => 'inspection-key');
  const attempt = makeInspectionRequest(null, 'listing', body, createKey);
  await expect(sendInspectionRequest(attempt)).rejects.toThrow('mất mạng');
  const retry = makeInspectionRequest(attempt, 'listing', { ...body }, createKey);
  await expect(sendInspectionRequest(retry)).resolves.toEqual({ bookingId });
  expect(createKey).toHaveBeenCalledTimes(1);
  expect(apiMock.mock.calls).toEqual(
    Array(2).fill([
      '/resale/my/listings/listing/inspections',
      { method: 'POST', body, idempotencyKey: 'inspection-key' },
    ]),
  );
});
