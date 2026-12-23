/// <reference types="jest" />
// Kiểm HC-54: chọn job từ liên kết và gửi ảnh báo cáo theo hợp đồng của KTV.
// HC-118: kiểm phản hồi hoàn tất trực tiếp khi gửi báo cáo ca làm lại.
import { Platform } from 'react-native';
import { api } from '@/lib/api-client';
import {
  findReportJob,
  inspectionCompletionBlocker,
  missingReportParts,
  submitReport,
} from './report';
jest.mock('react-native', () => ({ Platform: { OS: 'android' } }), { virtual: true });
jest.mock('@/lib/api-client', () => ({ api: jest.fn() }), { virtual: true });
const call = jest.mocked(api);
const id = '04fdb045-0be5-4bb0-a50f-b166440f6152';
const path = '/technician/jobs/' + id + '/report';
const checkedItems = ['scope', 'result', 'cleanup'];
const photos = { before: 'file:///1.jpg', after: 'file:///2.jpg' };
const ticket = (phase: string) => ({
  objectKey: phase,
  uploadUrl: path + '/photos/' + phase,
  expiresAt: new Date().toISOString(),
});
beforeEach(() => call.mockReset());
it('stops on a forbidden job', async () => {
  call.mockRejectedValueOnce({ status: 403 });
  await expect(submitReport(id, photos, '', checkedItems)).rejects.toMatchObject({ status: 403 });
  expect(call).toHaveBeenCalledTimes(1);
});
it('never submits when the second upload is refused', async () => {
  call
    .mockResolvedValueOnce(ticket('before'))
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(ticket('after'))
    .mockRejectedValueOnce({ status: 404 });
  await expect(submitReport(id, photos, '', checkedItems)).rejects.toMatchObject({ status: 404 });
  expect(call).toHaveBeenCalledTimes(4);
});
// HC-118: giữ nguyên trạng thái hoàn tất do server trả về sau khi gửi đủ hai ảnh.
it.each(['WORK_DONE', 'COMPLETED'])('submits both photos and returns %s', async (status) => {
  const body = { beforePhotoKey: 'before', afterPhotoKey: 'after', note: 'OK' };
  call
    .mockResolvedValueOnce(ticket('before'))
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(ticket('after'))
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({
      ...body,
      status,
      bookingId: id,
      version: 2,
      createdAt: new Date().toISOString(),
    });
  await expect(submitReport(id, photos, ' OK ', checkedItems)).resolves.toMatchObject({
    bookingId: id,
    status,
  });
  expect(call).toHaveBeenNthCalledWith(2, ticket('before').uploadUrl, {
    method: 'PUT',
    body: expect.any(FormData),
  });
  expect(call).toHaveBeenLastCalledWith(path, { method: 'POST', body: { ...body, checkedItems } });
});

it('chọn đúng job đang thực hiện hoặc trả về danh sách nếu thiếu job', () => {
  const jobs = [
    { id: 'other', status: 'IN_PROGRESS' },
    { id, status: 'IN_PROGRESS' },
    { id: 'done', status: 'WORK_DONE' },
  ] as const;
  // HC-54: liên kết cũ trỏ tới job đã xong không được mở biểu mẫu.
  expect(findReportJob([...jobs], id)).toBe(jobs[1]);
  expect(findReportJob([...jobs], 'missing')).toBeUndefined();
  expect(findReportJob([...jobs], 'done')).toBeUndefined();
});

it('gửi Blob JPEG thay cho đối tượng URI khi báo cáo trên web', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'web');
  const uri = 'data:image/jpeg;base64,/9g=';
  call
    .mockResolvedValueOnce(ticket('before'))
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(ticket('after'))
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({
      bookingId: id,
      status: 'WORK_DONE',
      version: 1,
      beforePhotoKey: 'before',
      afterPhotoKey: 'after',
      note: null,
      createdAt: new Date().toISOString(),
    });
  try {
    await submitReport(id, { before: uri, after: uri }, '', checkedItems);
    // Expo web cần dữ liệu nhị phân để máy chủ nhận được trường ảnh multipart.
    for (const [index, phase] of [
      [1, 'before'],
      [3, 'after'],
    ] as const) {
      const body = call.mock.calls[index][1]?.body as FormData;
      expect(body.get('photo')).toMatchObject({
        name: phase + '.jpg',
        type: 'image/jpeg',
        size: 2,
      });
    }
  } finally {
    platform.restore();
  }
});

it('nói rõ phần báo cáo còn thiếu', () => {
  expect(missingReportParts({ before: 'a', after: '' }, 1, 3)).toEqual([
    'ảnh sau khi làm',
    '2 mục kiểm tra',
  ]);
  expect(missingReportParts(photos, 3, 3)).toEqual([]);
});

// Spec resale §6.2: khóa báo cáo hoàn thành cho đến khi server xác nhận có phiếu.
it('chặn gửi báo cáo khi chưa xác nhận có phiếu và giữ luồng thường', () => {
  expect(inspectionCompletionBlocker(true, 'missing')).toContain('Nộp phiếu kiểm định');
  expect(inspectionCompletionBlocker(true, 'checking')).toContain('Đang kiểm tra');
  expect(inspectionCompletionBlocker(true, 'error')).toContain('thử lại');
  expect(inspectionCompletionBlocker(true, 'submitted')).toBeNull();
  expect(inspectionCompletionBlocker(false, 'missing')).toBeNull();
});
