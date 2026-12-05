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

    expect(findVouchersInWindow).toHaveBeenCalledWith(now);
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
