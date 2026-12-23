import { AppException } from '../../../common/http/app.exception';
import type { Voucher } from '../../../generated/prisma/client';
import type { CatalogRepository } from '../repository/catalog.repository';
import { CatalogService } from './catalog.service';

const voucher = (over: Partial<Voucher>): Voucher => ({
  id: '0190a000-0000-7000-8000-000000000002',
  code: 'V',
  discountType: 'FIXED',
  value: 10_000,
  maxDiscount: null,
  minOrder: 0,
  startsAt: new Date('2026-01-01T00:00:00Z'),
  endsAt: new Date('2027-01-01T00:00:00Z'),
  usageLimit: null,
  usedCount: 0,
  ownerId: null,
  ...over,
});

describe('CatalogService', () => {
  const now = new Date('2026-06-15T00:00:00Z');

  const build = (repo: Partial<CatalogRepository>) => new CatalogService(repo as CatalogRepository);

  it('getBookingOptions drops used-up vouchers using the injected clock', async () => {
    const findVouchersInWindow = jest
      .fn()
      .mockResolvedValue([
        voucher({ code: 'OK' }),
        voucher({ code: 'USED_UP', usageLimit: 5, usedCount: 5 }),
      ]);
    const service = build({
      findSettings: jest.fn().mockResolvedValue([
        { key: 'PLATFORM_FEE', value: 15_000 },
        { key: 'REPAIR_DIAGNOSTIC_FEE', value: 45_000 },
        { key: 'REPAIR_WARRANTY_RATE_BP', value: 800 },
        { key: 'REPAIR_WARRANTY_DAYS', value: 14 },
      ]),
      findActiveAddOns: jest.fn().mockResolvedValue([]),
      findVouchersInWindow,
    });

    const options = await service.getBookingOptions(now);

    expect(findVouchersInWindow).toHaveBeenCalledWith(now, undefined);
    expect(options.platformFee).toBe(15_000);
    expect(options.vouchers.map((v) => v.code)).toEqual(['OK']);
  });

  it('getService throws CATALOG_SERVICE_NOT_FOUND (404) for a missing or inactive service', async () => {
    const service = build({ findActiveServiceById: jest.fn().mockResolvedValue(null) });
    await expect(service.getService('0190a000-0000-7000-8000-000000000009')).rejects.toMatchObject({
      code: 'CATALOG_SERVICE_NOT_FOUND',
      status: 404,
    });
    await expect(service.getService('0190a000-0000-7000-8000-000000000009')).rejects.toBeInstanceOf(
      AppException,
    );
  });
});

// HC-29: use case quote. Repository được mock; công thức đã có test riêng ở domain/quote.calculator.spec.ts,
// nên ở đây chỉ kiểm phần điều phối: 404, đổi lỗi domain sang AppException 400, và đọc dữ liệu đúng.
describe('CatalogService.quote', () => {
  const now = new Date('2026-06-15T00:00:00Z');
  const ID = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
  const settings = [
    { key: 'PLATFORM_FEE', value: 15_000 },
    { key: 'REPAIR_DIAGNOSTIC_FEE', value: 100_000 },
    { key: 'REPAIR_WARRANTY_RATE_BP', value: 800 },
    { key: 'REPAIR_WARRANTY_DAYS', value: 14 },
  ];
  const cleaningService = {
    id: ID(1),
    domain: 'CLEANING',
    title: 'Vệ sinh',
    basePrice: 180_000,
    durationMin: 75,
  };
  const build = (repo: Record<string, jest.Mock>) =>
    new CatalogService({
      findSettings: jest.fn().mockResolvedValue(settings),
      ...repo,
    } as unknown as CatalogRepository);

  // HC-33: giá và thời lượng dùng để tạo booking phải lấy từ cùng dữ liệu của báo giá.
  it('computes CLEANING and includes the server-side snapshots for booking', async () => {
    const service = build({
      findActiveServiceById: jest.fn().mockResolvedValue(cleaningService),
      findActiveAddOnsByIds: jest.fn().mockResolvedValue([
        { id: ID(10), label: 'A', price: 20_000 },
        { id: ID(11), label: 'B', price: 45_000 },
      ]),
      findVoucherByCode: jest
        .fn()
        .mockResolvedValue(voucher({ code: 'OK', value: 30_000, minOrder: 150_000 })),
    });
    const q = await service.quote(
      { serviceId: ID(1), addOnIds: [ID(10), ID(11)], voucherCode: 'OK' },
      now,
    );
    expect(q).toMatchObject({
      serviceAmount: 245_000,
      platformFee: 15_000,
      discount: 30_000,
      total: 230_000,
      booking: {
        service: { id: ID(1), domain: 'CLEANING', title: 'Vệ sinh' },
        durationMin: 75,
        addOns: [
          { addOnId: ID(10), price: 20_000 },
          { addOnId: ID(11), price: 45_000 },
        ],
      },
    });
  });

  it('throws CATALOG_SERVICE_NOT_FOUND (404) for a missing or inactive service', async () => {
    const service = build({ findActiveServiceById: jest.fn().mockResolvedValue(null) });
    await expect(service.quote({ serviceId: ID(1), addOnIds: [] }, now)).rejects.toMatchObject({
      code: 'CATALOG_SERVICE_NOT_FOUND',
      status: 404,
    });
  });

  it('maps domain errors to AppException 400 keeping the code', async () => {
    const repair = { id: ID(2), domain: 'REPAIR', title: 'Sửa', basePrice: 1 };
    const appliance = { id: ID(3), domain: 'APPLIANCE', title: 'Máy lạnh', basePrice: 1 };
    const cases: Array<[Record<string, jest.Mock>, object, string]> = [
      // REPAIR thiếu urgencyId
      [
        { findActiveServiceById: jest.fn().mockResolvedValue(repair) },
        { serviceId: ID(2), addOnIds: [] },
        'QUOTE_OPTION_INVALID',
      ],
      // add-on không tồn tại/đã tắt (repo trả thiếu)
      [
        {
          findActiveServiceById: jest.fn().mockResolvedValue(cleaningService),
          findActiveAddOnsByIds: jest.fn().mockResolvedValue([]),
        },
        { serviceId: ID(1), addOnIds: [ID(10)] },
        'QUOTE_OPTION_INVALID',
      ],
      // mã voucher không tồn tại
      [
        {
          findActiveServiceById: jest.fn().mockResolvedValue(cleaningService),
          findVoucherByCode: jest.fn().mockResolvedValue(null),
        },
        { serviceId: ID(1), addOnIds: [], voucherCode: 'NOPE' },
        'VOUCHER_INVALID',
      ],
      // APPLIANCE
      [
        { findActiveServiceById: jest.fn().mockResolvedValue(appliance) },
        { serviceId: ID(3), addOnIds: [] },
        'QUOTE_DOMAIN_UNSUPPORTED',
      ],
    ];
    for (const [repo, body, code] of cases) {
      const error: unknown = await build(repo)
        .quote(body as never, now)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject({ code, status: 400 });
    }
  });

  it('skips add-on/urgency/voucher reads when the client did not send them', async () => {
    const findActiveAddOnsByIds = jest.fn();
    const findVoucherByCode = jest.fn();
    const service = build({
      findActiveServiceById: jest.fn().mockResolvedValue(cleaningService),
      findActiveAddOnsByIds,
      findVoucherByCode,
    });
    const q = await service.quote({ serviceId: ID(1), addOnIds: [] }, now);
    expect(q.total).toBe(195_000);
    expect(findActiveAddOnsByIds).not.toHaveBeenCalled();
    expect(findVoucherByCode).not.toHaveBeenCalled();
  });
});

// Spec resale §6.1: chỉ báo giá được khi caller nội bộ bật quyền kiểm định.
describe('CatalogService inspection access', () => {
  const row = {
    id: 'inspection-id',
    domain: 'INSPECTION',
    title: 'Kiểm định',
    basePrice: 150_000,
    durationMin: 120,
  };
  const now = new Date('2026-06-15T00:00:00Z');
  const repo = {
    findActiveServiceById: jest.fn((_id, _tx, allowInspection) =>
      Promise.resolve(allowInspection ? row : null),
    ),
    findSettings: jest.fn().mockResolvedValue([
      { key: 'PLATFORM_FEE', value: 15_000 },
      { key: 'REPAIR_DIAGNOSTIC_FEE', value: 100_000 },
      { key: 'REPAIR_WARRANTY_RATE_BP', value: 800 },
      { key: 'REPAIR_WARRANTY_DAYS', value: 14 },
    ]),
  };
  const service = new CatalogService(repo as unknown as CatalogRepository);

  it('hides inspection from public quotes and prices it for internal callers', async () => {
    const input = { serviceId: row.id, addOnIds: [] };
    await expect(service.quote(input, now)).rejects.toMatchObject({
      code: 'CATALOG_SERVICE_NOT_FOUND',
      status: 404,
    });
    await expect(
      service.quote(input, now, undefined, undefined, { allowInspection: true }),
    ).resolves.toMatchObject({ total: 165_000 });
  });

  // Spec resale §6.4: dùng mức cấu hình và hỗ trợ dữ liệu chưa seed khóa mới.
  it.each([
    [[], 10_000],
    [[{ key: 'RESALE_LISTING_FEE', value: 12_000 }], 12_000],
  ] as const)('reads the listing fee setting %j', async (settings, expected) => {
    repo.findSettings.mockResolvedValueOnce(settings);
    await expect(service.getResaleListingFee()).resolves.toBe(expected);
  });
});
