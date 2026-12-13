import {
  toBookingOptions,
  toPricingSettings,
  toRepairOptions,
  toServiceView,
  toVoucherView,
} from './catalog.mapper';
import type {
  AddOn,
  CatalogSetting,
  RepairRoom,
  RepairUrgency,
  Service,
  Voucher,
} from '../../../generated/prisma/client';

const service: Service = {
  id: '0190a000-0000-7000-8000-000000000001',
  code: 'cleaning-aircon',
  domain: 'CLEANING',
  title: 'Vệ sinh máy lạnh',
  description: 'Mô tả',
  basePrice: 180_000,
  durationMin: 60,
  isActive: true,
  subtitle: 'Phụ đề',
  includedAreas: ['Máy lạnh'],
  responseLabel: null,
  demandLabel: 'Cao',
  sortOrder: 10,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const voucher: Voucher = {
  id: '0190a000-0000-7000-8000-000000000002',
  code: 'HOMECARE10',
  discountType: 'FIXED',
  value: 30_000,
  maxDiscount: null,
  minOrder: 150_000,
  startsAt: new Date('2026-01-01T00:00:00Z'),
  endsAt: new Date('2027-12-31T23:59:59Z'),
  usageLimit: 1000,
  ownerId: null,
  usedCount: 7,
};

const addOn: AddOn = {
  id: '0190a000-0000-7000-8000-000000000003',
  code: 'priority',
  label: 'Ưu tiên',
  price: 30_000,
  isActive: true,
};

const settings: CatalogSetting[] = [
  { key: 'PLATFORM_FEE', value: 15_000, updatedAt: new Date() },
  { key: 'REPAIR_DIAGNOSTIC_FEE', value: 45_000, updatedAt: new Date() },
  { key: 'REPAIR_WARRANTY_RATE_BP', value: 800, updatedAt: new Date() },
  { key: 'REPAIR_WARRANTY_DAYS', value: 14, updatedAt: new Date() },
];

describe('catalog mapper', () => {
  it('maps a service row without internal timestamps or the active flag', () => {
    const view = toServiceView(service);
    expect(view).toEqual({
      id: service.id,
      code: 'cleaning-aircon',
      domain: 'CLEANING',
      title: 'Vệ sinh máy lạnh',
      subtitle: 'Phụ đề',
      description: 'Mô tả',
      includedAreas: ['Máy lạnh'],
      basePrice: 180_000,
      durationMin: 60,
      responseLabel: null,
      demandLabel: 'Cao',
    });
  });

  it('never exposes voucher id or usage counters', () => {
    const view = toVoucherView(voucher);
    expect(Object.keys(view).sort()).toEqual(
      ['code', 'discountType', 'endsAt', 'maxDiscount', 'minOrder', 'value'].sort(),
    );
    expect(view.endsAt).toBe('2027-12-31T23:59:59.000Z');
  });

  it('builds typed pricing settings and fails loudly when a key is missing', () => {
    expect(toPricingSettings(settings)).toEqual({
      platformFee: 15_000,
      repairDiagnosticFee: 45_000,
      repairWarrantyRateBp: 800,
      repairWarrantyDays: 14,
    });
    expect(() => toPricingSettings(settings.slice(1))).toThrow(/PLATFORM_FEE/);
  });

  it('assembles booking and repair options', () => {
    const pricing = toPricingSettings(settings);
    expect(toBookingOptions(pricing, [addOn], [voucher])).toMatchObject({
      platformFee: 15_000,
      addOns: [{ code: 'priority', price: 30_000 }],
      vouchers: [{ code: 'HOMECARE10' }],
    });

    const urgency: RepairUrgency = {
      id: '0190a000-0000-7000-8000-000000000004',
      code: 'priority',
      label: 'Ưu tiên',
      fee: 65_000,
      etaLabel: '2 giờ',
      sortOrder: 20,
      isActive: true,
    };
    const room: RepairRoom = {
      id: '0190a000-0000-7000-8000-000000000005',
      label: 'Bếp',
      sortOrder: 10,
      isActive: true,
    };
    expect(toRepairOptions(pricing, [urgency], [room])).toEqual({
      diagnosticFee: 45_000,
      warrantyRateBp: 800,
      warrantyDays: 14,
      urgencyLevels: [
        { id: urgency.id, code: 'priority', label: 'Ưu tiên', fee: 65_000, etaLabel: '2 giờ' },
      ],
      rooms: ['Bếp'],
    });
  });
});
