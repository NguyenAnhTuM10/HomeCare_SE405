// Test lớp gọi API của phiếu KTV theo spec resale §6.2, không cần chạy server.
// Màn phiếu dùng kết quả này sau khi server nhận một lần nộp.
import { ApiError, api } from '@/lib/api-client';
import { submitInspectionReport } from './report-api';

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
jest.mock('expo-crypto', () => ({ randomUUID: () => 'first-key' }));

const bookingId = '04fdb045-0be5-4bb0-a50f-b166440f6152';
const path = '/resale/inspections/' + bookingId;
const body = {
  results: [{ code: 'identity.serial', answer: 'OK' }] as const,
  labelPhotoKey: 'label',
};
const request = { ...body, results: [...body.results] };
const report = {
  results: request.results,
  serial: 'ABC',
  labelPhoto: bookingId,
  grade: 'GOOD',
  submittedAt: '2026-12-22T08:00:00Z',
  expiresAt: '2027-01-21T08:00:00Z',
};

beforeEach(() => jest.mocked(api).mockReset());

it('gửi khóa idempotency và trả về nguyên tổng tiền của server', async () => {
  jest
    .mocked(api)
    .mockResolvedValue({ grade: 'GOOD', canPublish: true, listingFee: 10000, total: 173456 });
  await expect(
    submitInspectionReport(bookingId, 'owner', { busy: false }, async () => request),
  ).resolves.toEqual({ grade: 'GOOD', total: 173456 });
  expect(api).toHaveBeenCalledWith(path + '/report', {
    method: 'POST',
    ownerId: 'owner',
    idempotencyKey: 'first-key',
    body: request,
  });
});

// GET trả phiếu đã nộp để tránh báo lỗi cho thao tác đã thành công.
it('tải lại phiếu khi server báo đã tồn tại', async () => {
  jest
    .mocked(api)
    .mockRejectedValueOnce(new ApiError(409, 'RESALE_REPORT_EXISTS', 'Phiếu đã có.'))
    .mockResolvedValueOnce({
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
      report,
      canQuote: false,
      recheck: null,
    });
  await expect(
    submitInspectionReport(bookingId, 'owner', { busy: false }, async () => request),
  ).resolves.toEqual({ grade: 'GOOD' });
  expect(api).toHaveBeenLastCalledWith(path, { ownerId: 'owner' });
});
