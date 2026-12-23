// Test lớp API của phiếu kiểm lại theo spec resale §6.2 và §7.
// Màn KTV dùng cùng lượt thử khi gửi lại để server chỉ ghi nhận một lần.
import { ApiError, api } from '@/lib/api-client';
import { randomUUID } from 'expo-crypto';
import type { Onsite, RecheckInspectionInput, TechnicianInspection } from '@homecare/shared';
import type { JobActionAttempt } from '../jobs/job-action';
import { readOnsite, submitRecheck } from './recheck-api';

jest.mock(
  '@/lib/api-client',
  () => ({
    api: jest.fn(),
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
jest.mock('../reports/report', () => ({ photoForm: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const bookingId = '04fdb045-0be5-4bb0-a50f-b166440f6152';
const quoteId = 'a200b430-849f-4863-aa2e-01b60502e8d0';
const ownerId = 'owner';
const inspectionPath = '/resale/inspections/' + bookingId;
const onsitePath = '/technician/jobs/' + bookingId + '/onsite';
const request: RecheckInspectionInput = {
  results: [{ code: 'safety.wiring', answer: 'OK' }],
  photoKeys: ['after-key'],
};
const reply = { grade: 'GOOD', canPublish: true, listingFee: 10000, total: 173456 };
const postOptions = {
  method: 'POST',
  ownerId,
  idempotencyKey: 'first-key',
  body: request,
};
const prepare = async () => request;

beforeEach(() => {
  jest.mocked(api).mockReset();
  jest.mocked(randomUUID).mockReset().mockReturnValue('next-key').mockReturnValueOnce('first-key');
});

it.each([
  [undefined, onsitePath],
  [quoteId, onsitePath + '?waiting=' + quoteId],
] as const)('đọc onsite với waiting=%s theo đúng tài khoản', async (waiting, path) => {
  const onsite: Onsite = {
    repair: true,
    canReportNoShow: false,
    quote: { id: quoteId, approved: null, amount: 123456, expiresInSec: 59 },
  };
  jest.mocked(api).mockResolvedValue(onsite);

  await expect(readOnsite(bookingId, ownerId, waiting)).resolves.toEqual(onsite);
  expect(api).toHaveBeenCalledWith(path, { ownerId });
});

it('nộp kiểm lại kèm khóa idempotency, tài khoản và trả tổng tiền server', async () => {
  jest.mocked(api).mockResolvedValue(reply);

  await expect(submitRecheck(bookingId, ownerId, { busy: false }, prepare)).resolves.toEqual({
    grade: 'GOOD',
    total: 173456,
  });
  expect(api).toHaveBeenCalledWith(inspectionPath + '/recheck', postOptions);
});

it('giữ nguyên khóa khi mất phản hồi và dùng lại khi thử lại', async () => {
  const failure = new Error('Mất mạng');
  jest.mocked(api).mockRejectedValueOnce(failure).mockResolvedValueOnce(reply);
  const attempt: JobActionAttempt = { busy: false };

  await expect(submitRecheck(bookingId, ownerId, attempt, prepare)).rejects.toBe(failure);
  expect(attempt.key).toBe('first-key');
  await expect(submitRecheck(bookingId, ownerId, attempt, prepare)).resolves.toEqual({
    grade: 'GOOD',
    total: 173456,
  });
  expect(api).toHaveBeenCalledTimes(2);
  expect(api).toHaveBeenNthCalledWith(1, inspectionPath + '/recheck', postOptions);
  expect(api).toHaveBeenNthCalledWith(2, inspectionPath + '/recheck', postOptions);
});

it('đọc lại và trả kết luận lần hai khi server đã nhận phiếu', async () => {
  const at = '2026-12-22T08:00:00Z';
  const inspection: TechnicianInspection = {
    bookingId,
    item: {
      category: 'WASHER',
      brand: 'LG',
      model: 'A',
      purchaseYear: null,
      warrantyUntil: null,
      hasInvoice: false,
      photos: [],
    },
    checklist: [],
    canQuote: false,
    report: {
      results: [{ code: 'safety.wiring', answer: 'DEFECT', note: 'Hở dây điện' }],
      serial: 'ABC',
      labelPhoto: bookingId,
      grade: 'FAILED',
      submittedAt: '2026-12-22T07:30:00Z',
      expiresAt: '2027-01-21T07:30:00Z',
    },
    recheck: { results: request.results, photos: [bookingId], grade: 'FAIR', at },
  };
  jest
    .mocked(api)
    .mockRejectedValueOnce(new ApiError(409, 'RESALE_REPORT_EXISTS', 'Phiếu đã có.'))
    .mockResolvedValueOnce(inspection);

  await expect(submitRecheck(bookingId, ownerId, { busy: false }, prepare)).resolves.toEqual({
    grade: 'FAIR',
  });
  expect(api).toHaveBeenNthCalledWith(1, inspectionPath + '/recheck', postOptions);
  expect(api).toHaveBeenNthCalledWith(2, inspectionPath, { ownerId });
});

it('bấm hai lần khi lượt đầu đang chạy chỉ nộp một lần', async () => {
  jest.mocked(api).mockResolvedValue(reply);
  const attempt: JobActionAttempt = { busy: false };
  const prepareOnce = jest.fn(prepare);

  const submissions = [
    submitRecheck(bookingId, ownerId, attempt, prepareOnce),
    submitRecheck(bookingId, ownerId, attempt, prepareOnce),
  ];

  await expect(Promise.all(submissions)).resolves.toEqual([
    { grade: 'GOOD', total: 173456 },
    undefined,
  ]);
  expect(prepareOnce).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledWith(inspectionPath + '/recheck', postOptions);
});
