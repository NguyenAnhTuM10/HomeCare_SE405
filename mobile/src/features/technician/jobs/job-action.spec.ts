// Kiểm điều kiện kết thúc kiểm tra HC-102 và cơ chế gửi lệnh HC-105 khi bấm lặp hoặc mất mạng.
// HC-118: kiểm bước bắt đầu và kết thúc ca bảo hành làm lại.
import { onsiteSchema } from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { ApiError } from '@/lib/api-client';
import {
  canFinishInspection,
  jobDetailActions,
  runJobAction,
  type JobActionAttempt,
} from './job-action';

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

// Spec resale §6.2 và §11: ca kiểm định bắt đầu rồi mới mở phiếu riêng.
it('bắt đầu ca kiểm định ngay khi đến và mở phiếu khi đang làm', () => {
  const job = { serviceDomain: 'INSPECTION', warrantyRedo: false } as const;
  expect(jobDetailActions({ ...job, status: 'ARRIVED' }, null)).toMatchObject({
    next: { to: 'IN_PROGRESS' },
    showOnsite: false,
    showInspectionReport: false,
  });
  expect(jobDetailActions({ ...job, status: 'IN_PROGRESS' }, null)).toMatchObject({
    showOnsite: false,
    showInspectionReport: true,
  });
});

it('giữ bước bắt đầu ca vệ sinh sau khi tải thông tin tại chỗ', () => {
  const job = { status: 'ARRIVED', warrantyRedo: false } as const;
  expect(jobDetailActions(job, null).next).toBeNull();
  expect(
    jobDetailActions(job, { repair: false, canReportNoShow: false, quote: null }),
  ).toMatchObject({ next: { to: 'IN_PROGRESS' }, showOnsite: true, showInspectionReport: false });
});

// HC-118: ca làm lại bắt đầu ngay cả khi chưa có dữ liệu báo giá tại chỗ.
it('hiện nút bắt đầu và bỏ báo giá khi KTV đến ca bảo hành', () => {
  const actions = jobDetailActions({ status: 'ARRIVED', warrantyRedo: true }, null);
  expect(actions.next).toEqual({ to: 'IN_PROGRESS', label: 'Bắt đầu thực hiện' });
  expect(actions.showOnsite).toBe(false);
  expect(jobDetailActions({ status: 'IN_PROGRESS', warrantyRedo: true }, null).showOnsite).toBe(
    false,
  );
});

// Ca sửa chữa thường vẫn hiện báo giá và chỉ được bắt đầu sau khi khách duyệt.
it('giữ điều kiện duyệt báo giá của ca sửa chữa thường', () => {
  const job = { status: 'ARRIVED', warrantyRedo: false } as const;
  const onsite = { repair: true, canReportNoShow: false, quote: null };
  expect(jobDetailActions(job, onsite)).toMatchObject({ showOnsite: true, next: null });
  const quote = { id: '04fdb045-0be5-4bb0-a50f-b166440f6152', approved: true, amount: 150_000 };
  expect(jobDetailActions(job, { ...onsite, quote }).next?.to).toBe('IN_PROGRESS');
});

// HC-118: ca làm lại hoàn tất sau báo cáo và không hiện thẻ thu tiền.
it('bỏ thẻ thu tiền khi ca bảo hành hoàn thành', () => {
  expect(jobDetailActions({ status: 'COMPLETED', warrantyRedo: true }, null).showCollection).toBe(
    false,
  );
  expect(jobDetailActions({ status: 'COMPLETED', warrantyRedo: false }, null).showCollection).toBe(
    true,
  );
});

it('chỉ kết thúc kiểm tra khi báo giá đầu bị từ chối', () => {
  const onsite = onsiteSchema.parse({
    repair: true,
    canReportNoShow: false,
    quote: { id: '04fdb045-0be5-4bb0-a50f-b166440f6152', approved: false, amount: 150_000 },
  });
  expect(canFinishInspection('ARRIVED', onsite)).toBe(true);
  // Từ chối báo giá bổ sung vẫn giữ công việc đang làm theo HC-102.
  expect(canFinishInspection('IN_PROGRESS', onsite)).toBe(false);
  expect(canFinishInspection('ARRIVED', { ...onsite, repair: false })).toBe(false);
  expect(canFinishInspection('ARRIVED', { ...onsite, quote: null })).toBe(false);
  expect(canFinishInspection('ARRIVED', null)).toBe(false);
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
