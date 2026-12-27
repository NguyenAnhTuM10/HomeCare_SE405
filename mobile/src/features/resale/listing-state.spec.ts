/**
 * Kiểm thử trạng thái cho các màn người bán (spec mục 5, 6.3 và 6.4).
 * Giữ các lựa chọn và lời báo phí khớp dữ liệu máy chủ.
 */
import type { ResaleListing, UpdateResaleListingInput } from '@homecare/shared';
import {
  dayLabel,
  inspectionTotals,
  inspectionFees,
  listingActions,
  listingStatusLabel,
  paperLabel,
  requiresReinspection,
  publishInput,
  progressStage,
  inspectionEntry,
} from './listing-state';

const inspection = {
  bookingId: 'booking',
  grade: 'GOOD',
  items: [],
  serial: null,
  listingFee: 0,
  underDispute: false,
  repair: null,
  expiresAt: '2099-01-01T00:00:00.000Z',
} as const satisfies Omit<NonNullable<ResaleListing['inspection']>, 'items'> & { items: [] };

it.each([
  ['DRAFT', 'Chưa kiểm định', ['inspect', 'edit']],
  ['INSPECTING', 'Đang kiểm định', []],
  ['READY', 'Đạt, chưa đăng', ['publish', 'inspect', 'edit']],
  ['BLOCKED', 'Không đạt', ['inspect', 'edit']],
  ['PUBLISHED', 'Đang đăng', ['hide', 'edit']],
  ['HIDDEN', 'Đã ẩn', ['publish', 'inspect', 'edit']],
] as const)('hiện nhãn và thao tác cho %s', (status, label, actions) => {
  const listing = { status, hiddenReason: null, suspended: false, inspection };
  expect(listingStatusLabel(listing)).toBe(label);
  expect(listingActions(listing)).toEqual(actions);
});

it('hiện đã bán và chỉ cho đăng lại khi phiếu đạt còn hạn', () => {
  const sold = { status: 'HIDDEN', hiddenReason: 'SOLD', suspended: false, inspection } as const;
  expect(listingStatusLabel(sold)).toBe('Đã bán');
  expect(listingActions(sold)).toContain('publish');
  expect(listingActions({ ...sold, inspection: { ...inspection, grade: 'FAILED' } })).not.toContain(
    'publish',
  );
  expect(
    listingActions({
      ...sold,
      inspection: { ...inspection, expiresAt: '2000-01-01T00:00:00.000Z' },
    }),
  ).not.toContain('publish');
});

it('báo ba khoản phí theo cấu hình và ghi đúng nhãn giấy tờ', () => {
  expect(
    inspectionFees({
      category: 'WASHER',
      inspectionFee: 123000,
      platformFee: 11000,
      listingFee: 9000,
      durationMin: 30,
    }),
  ).toEqual([
    'Phí kiểm định 123.000đ',
    'Phí dịch vụ 11.000đ',
    'Phí đăng tin 9.000đ, chỉ thu khi máy đạt',
  ]);
  expect(paperLabel(true)).toBe('KTV đã đối chiếu');
  expect(paperLabel(false)).toBe('Người bán cung cấp');
});

it('chỉ cảnh báo khi sửa thông tin nhận dạng của máy đã có kết luận', () => {
  const listing = { inspection };
  const changes: UpdateResaleListingInput[] = [
    { brand: 'LG' },
    { model: 'A' },
    { category: 'FRIDGE' },
    { photoKeys: ['key'] },
  ];
  for (const change of changes) expect(requiresReinspection(listing, change)).toBe(true);
  expect(requiresReinspection(listing, { purchaseYear: 2020, askingPrice: 100000 })).toBe(false);
  expect(requiresReinspection({ inspection: null }, { brand: 'LG' })).toBe(false);
});

it('yêu cầu số công khai và xác nhận trước khi gửi giá bán', () => {
  expect(publishInput('100000', null, true)).toBeNull();
  expect(publishInput('100000', '0900000000', false)).toBeNull();
  expect(publishInput('99999', '0900000000', true)).toBeNull();
  expect(publishInput('100000', '0900000000', true)).toEqual({ askingPrice: 100000 });
});

// Mục 6.4: tổng khi máy đạt và không đạt phải khớp hóa đơn server tính.
it('tính tổng phải trả cho máy đạt và không đạt', () => {
  expect(
    inspectionTotals({
      category: 'WASHER',
      inspectionFee: 150_000,
      platformFee: 15_000,
      listingFee: 10_000,
      durationMin: 120,
    }),
  ).toEqual({ passed: '175.000đ', failed: '165.000đ' });
  expect(dayLabel('2027-03-05')).toBe('05/03/2027');
});

// Mục 6.1, 5: phiếu bị khiếu nại hoặc hết hạn thì không mời đăng, và nhãn không còn là "Đang đăng".
it('treo tin khi phiếu bị khiếu nại và báo khi phiếu hết hạn', () => {
  const disputed = { ...inspection, underDispute: true };
  const published = { status: 'PUBLISHED', hiddenReason: null, suspended: false } as const;
  expect(listingActions({ status: 'READY', suspended: false, inspection: disputed })).not.toContain(
    'publish',
  );
  expect(listingStatusLabel({ ...published, inspection })).toBe('Đang đăng');
  expect(listingStatusLabel({ ...published, inspection: disputed })).toBe('Tạm treo');
  expect(
    listingStatusLabel({
      ...published,
      inspection: { ...inspection, expiresAt: '2000-01-01T00:00:00.000Z' },
    }),
  ).toBe('Phiếu hết hạn');
});

// Mục 5: admin treo tin thì nhãn nói thật ở mọi trạng thái và không mời đăng.
it.each(['READY', 'PUBLISHED', 'HIDDEN'] as const)('tin %s bị admin treo', (status) => {
  const listing = { status, hiddenReason: null, suspended: true, inspection };
  expect(listingStatusLabel(listing)).toBe('Tạm treo');
  expect(listingActions(listing)).not.toContain('publish');
});

it.each([
  ['DRAFT', null, inspection, 1],
  ['INSPECTING', null, null, 1],
  ['BLOCKED', null, { ...inspection, grade: 'FAILED' }, 1],
  ['READY', null, inspection, 2],
  ['READY', null, { ...inspection, expiresAt: '2000-01-01T00:00:00.000Z' }, 1],
  ['PUBLISHED', null, inspection, 3],
  ['HIDDEN', 'PAUSED', inspection, 2],
  ['HIDDEN', 'SOLD', inspection, 3],
] as const)('chặng của tin %s %s', (status, hiddenReason, report, stage) => {
  expect(
    progressStage({
      status,
      hiddenReason,
      inspection: report && { ...report, items: [] },
    }),
  ).toBe(stage);
});

describe('self declared listings', () => {
  const sofa = { category: 'FURNITURE' as const, suspended: false, inspection: null };
  it('publishes a draft without inspection', () => {
    expect(listingActions({ ...sofa, status: 'DRAFT' })).toEqual(['publish', 'edit']);
    expect(listingStatusLabel({ ...sofa, status: 'DRAFT', hiddenReason: null })).toBe('Chưa đăng');
  });
  it('keeps a suspended one from publishing', () => {
    expect(listingActions({ ...sofa, status: 'HIDDEN', suspended: true })).toEqual(['edit']);
  });
});

describe('lối vào kiểm định ở trang Bán hàng', () => {
  const machine = (id: string, status: 'DRAFT' | 'INSPECTING' | 'PUBLISHED', extra = {}) => ({
    id,
    status,
    suspended: false,
    brand: 'LG',
    model: 'FV14',
    category: 'WASHER' as const,
    ...extra,
  });

  it('ưu tiên máy đang kiểm, rồi hồ sơ chờ, cuối cùng mới mời tạo hồ sơ', () => {
    expect(inspectionEntry([machine('a', 'DRAFT'), machine('b', 'INSPECTING')])).toMatchObject({
      title: 'Đang kiểm định',
      listingId: 'b',
    });
    expect(inspectionEntry([machine('a', 'DRAFT')])).toMatchObject({
      listingId: 'a',
      inspect: true,
    });
    expect(inspectionEntry([machine('a', 'PUBLISHED')]).listingId).toBeUndefined();
    expect(inspectionEntry(undefined).listingId).toBeUndefined();
  });

  it('bỏ qua món tự khai và tin bị treo', () => {
    expect(
      inspectionEntry([
        machine('a', 'DRAFT', { category: 'DECOR' }),
        machine('b', 'DRAFT', { suspended: true }),
      ]).listingId,
    ).toBeUndefined();
  });
});
