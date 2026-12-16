/// <reference types="jest" />
import { api } from '@/lib/api-client';
import { submitReport } from './report';
jest.mock('@/lib/api-client', () => ({ api: jest.fn() }), { virtual: true });
const call = jest.mocked(api);
const id = '04fdb045-0be5-4bb0-a50f-b166440f6152';
const path = '/technician/jobs/' + id + '/report';
const photos = { before: 'file:///1.jpg', after: 'file:///2.jpg' };
const ticket = (phase: string) => ({
  objectKey: phase,
  uploadUrl: path + '/photos/' + phase,
  expiresAt: new Date().toISOString(),
});
beforeEach(() => call.mockReset());
it('stops on a forbidden job', async () => {
  call.mockRejectedValueOnce({ status: 403 });
  await expect(submitReport(id, photos, '')).rejects.toMatchObject({ status: 403 });
  expect(call).toHaveBeenCalledTimes(1);
});
it('never submits when the second upload is refused', async () => {
  call
    .mockResolvedValueOnce(ticket('before'))
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(ticket('after'))
    .mockRejectedValueOnce({ status: 404 });
  await expect(submitReport(id, photos, '')).rejects.toMatchObject({ status: 404 });
  expect(call).toHaveBeenCalledTimes(4);
});
it('submits both uploaded keys and trimmed note', async () => {
  const body = { beforePhotoKey: 'before', afterPhotoKey: 'after', note: 'OK' };
  call
    .mockResolvedValueOnce(ticket('before'))
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(ticket('after'))
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({
      ...body,
      status: 'WORK_DONE',
      bookingId: id,
      version: 2,
      createdAt: new Date().toISOString(),
    });
  await submitReport(id, photos, ' OK ');
  expect(call).toHaveBeenNthCalledWith(2, ticket('before').uploadUrl, {
    method: 'PUT',
    body: expect.any(FormData),
  });
  expect(call).toHaveBeenLastCalledWith(path, { method: 'POST', body });
});
