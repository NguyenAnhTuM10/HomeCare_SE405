// Kiểm các nút của từng bước công việc và cơ chế gửi lệnh HC-105 khi bấm lặp hoặc mất mạng.
import type { TechnicianJob } from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { ApiError } from '@/lib/api-client';
import { jobDetailActions, runJobAction, type JobActionAttempt } from './job-action';

jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));
jest.mock(
  '@/lib/api-client',
  () => ({
    ApiError: class extends Error {
      constructor(
        readonly status: number,
        readonly code: string,
        message: string,
      ) {
        super(message);
      }
    },
  }),
  { virtual: true },
);

beforeEach(() => {
  jest.mocked(randomUUID).mockReset().mockReturnValue('first-key');
});

// Giá chốt lúc đặt nên ca nào đến nơi cũng bắt đầu ngay, không chờ khách duyệt báo giá.
it.each(['CLEANING', 'REPAIR', 'INSPECTION'] as const)('ca %s bắt đầu ngay khi đến', (domain) => {
  const job = { serviceDomain: domain, warrantyRedo: false } as const;
  expect(jobDetailActions({ ...job, status: 'ARRIVED' }).next).toEqual({
    to: 'IN_PROGRESS',
    label: 'Bắt đầu thực hiện',
  });
  // Chỉ ca kiểm định có phiếu riêng, và chỉ mở khi đang làm.
  expect(jobDetailActions({ ...job, status: 'IN_PROGRESS' }).showInspectionReport).toBe(
    domain === 'INSPECTION',
  );
  expect(jobDetailActions({ ...job, status: 'ARRIVED' }).showInspectionReport).toBe(false);
});

// Khách có thể trả trước ngay sau khi đặt, nên thẻ tiền có mặt từ lúc thợ nhận việc.
it('hiện thẻ tiền từ lúc nhận việc, trừ ca làm lại miễn phí', () => {
  const shown = (status: TechnicianJob['status'], warrantyRedo = false) =>
    jobDetailActions({ status, warrantyRedo }).showCollection;
  expect(shown('OFFERED')).toBe(false);
  for (const status of ['ASSIGNED', 'IN_PROGRESS', 'WORK_DONE', 'COMPLETED'] as const) {
    expect(shown(status)).toBe(true);
    expect(shown(status, true)).toBe(false);
  }
});

it('hai lần bấm đồng thời chỉ gửi một yêu cầu và đọc lại một lần', async () => {
  const attempt: JobActionAttempt = { busy: false };
  const submit = jest.fn().mockResolvedValue(undefined);
  const reload = jest.fn().mockResolvedValue(undefined);
  // Gọi lần hai ngay trong cùng lượt JS, trước khi nút kịp đổi trạng thái.
  await Promise.all([runJobAction(attempt, submit, reload), runJobAction(attempt, submit, reload)]);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(attempt).toEqual({ busy: false, key: undefined });
});

it.each([
  [0, 'INTERNAL'],
  [503, 'INTERNAL'],
  [409, 'IDEMPOTENCY_IN_PROGRESS'],
] as const)('dùng lại key sau lỗi %s %s', async (status, code) => {
  const attempt: JobActionAttempt = { busy: false };
  const error = new ApiError(status, code, 'Chưa rõ kết quả.');
  const submit = jest.fn().mockRejectedValueOnce(error).mockResolvedValueOnce(undefined);
  const reload = jest.fn().mockResolvedValue(undefined);
  // Phản hồi chưa rõ có thể đến sau commit nên lần thử lại phải dùng đúng key cũ.
  await expect(runJobAction(attempt, submit, reload)).rejects.toBe(error);
  expect(reload).toHaveBeenCalledTimes(1);
  await runJobAction(attempt, submit, reload);
  expect(submit.mock.calls).toEqual([['first-key'], ['first-key']]);
  expect(randomUUID).toHaveBeenCalledTimes(1);
  expect(reload).toHaveBeenCalledTimes(2);
});

it('đổi key sau khi server trả kết quả từ chối dứt khoát', async () => {
  const attempt: JobActionAttempt = { busy: false };
  const error = new ApiError(409, 'PAYMENT_NOT_ALLOWED', 'Chưa thể thu tiền.');
  const submit = jest.fn().mockRejectedValueOnce(error).mockResolvedValueOnce(undefined);
  const reload = jest.fn().mockResolvedValue(undefined);
  jest.mocked(randomUUID).mockReturnValueOnce('first-key').mockReturnValueOnce('second-key');

  await expect(runJobAction(attempt, submit, reload)).rejects.toBe(error);
  await runJobAction(attempt, submit, reload);
  expect(submit.mock.calls).toEqual([['first-key'], ['second-key']]);
});
