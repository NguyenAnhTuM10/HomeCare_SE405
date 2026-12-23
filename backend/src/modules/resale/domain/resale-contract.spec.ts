// Unit test cho hợp đồng packages/shared/src/resale.ts: client không được gửi trường server quyết định
// (CLAUDE.md quy tắc 2, 4; docs/specs/resale.md mục 6.4). Đặt ở đây vì pnpm test của backend chạy nó.
import {
  bookResaleInspectionSchema,
  createResaleListingSchema,
  hideResaleListingSchema,
  inspectionResultSchema,
  publishResaleListingSchema,
  submitInspectionReportSchema,
  updateResaleListingSchema,
} from '@homecare/shared';

const id = '0193f000-0000-7000-8000-000000000001';
const listing = {
  category: 'WASHER',
  brand: 'LG',
  model: 'FV1409',
  hasInvoice: false,
  photoKeys: ['resale/listings/a/b.jpg'],
};
const report = {
  results: [{ code: 'identity.serial', answer: 'OK' }],
  serial: 'AB12C',
  labelPhotoKey: 'resale/inspections/a/b.jpg',
};

const requests = [
  ['tạo hồ sơ', createResaleListingSchema, listing],
  ['sửa hồ sơ', updateResaleListingSchema, { askingPrice: 500_000 }],
  [
    'đặt kiểm định',
    bookResaleInspectionSchema,
    { addressId: id, scheduledStart: '2026-12-24T09:00:00+07:00' },
  ],
  ['nộp phiếu', submitInspectionReportSchema, report],
  ['đăng tin', publishResaleListingSchema, { askingPrice: 500_000 }],
  ['ẩn tin', hideResaleListingSchema, { reason: 'SOLD' }],
] as const;

const serverOwned = {
  grade: 'GOOD',
  status: 'PUBLISHED',
  inspectionFee: 0,
  platformFee: 0,
  listingFee: 0,
  total: 0,
  sellerId: id,
};

describe.each(requests)('schema %s', (_name, schema, valid) => {
  it('nhận body hợp lệ', () => {
    expect(schema.safeParse(valid).success).toBe(true);
  });
  it.each(Object.entries(serverOwned))('từ chối trường %s', (key, value) => {
    expect(schema.safeParse({ ...valid, [key]: value }).success).toBe(false);
  });
});

describe('giới hạn dữ liệu', () => {
  it.each([
    [99_999, false],
    [100_000, true],
    [50_000_000, true],
    [50_000_001, false],
    [100_000.5, false],
  ])('giá bán %d', (askingPrice, ok) => {
    expect(publishResaleListingSchema.safeParse({ askingPrice }).success).toBe(ok);
    expect(updateResaleListingSchema.safeParse({ askingPrice }).success).toBe(ok);
  });
  it.each([
    [0, false],
    [1, true],
    [6, true],
    [7, false],
  ])('%d ảnh', (count, ok) => {
    const photoKeys = Array.from({ length: count }, (_, index) => `k${index}`);
    expect(createResaleListingSchema.safeParse({ ...listing, photoKeys }).success).toBe(ok);
  });
  it('không nhận khóa ảnh trùng', () => {
    const body = { ...listing, photoKeys: ['k', 'k'] };
    expect(createResaleListingSchema.safeParse(body).success).toBe(false);
  });
  it('mục phiếu strict, ghi chú 1..500 ký tự', () => {
    const item = { code: 'condition.body', answer: 'DEFECT' };
    const ok = (extra: object) => inspectionResultSchema.safeParse({ ...item, ...extra }).success;
    expect(ok({ note: 'x'.repeat(500) })).toBe(true);
    expect(ok({ note: 'x'.repeat(501) })).toBe(false);
    expect(ok({ note: '' })).toBe(false);
    expect(ok({ grade: 'GOOD' })).toBe(false);
  });
  it('người bán không tự ẩn với lý do của hệ thống', () => {
    expect(hideResaleListingSchema.safeParse({ reason: 'EXPIRED' }).success).toBe(false);
  });
});
