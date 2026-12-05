import type {
  AddOnView,
  BookingOptionsResponse,
  RepairOptionsResponse,
  RepairUrgencyView,
  ServiceView,
  VoucherView,
} from '@homecare/shared';
import type {
  AddOn,
  CatalogSetting,
  RepairRoom,
  RepairUrgency,
  Service,
  Voucher,
} from '../../generated/prisma/client';

/** Pure row -> app DTO functions. Anything not listed here never leaves the server. */

export const toServiceView = (row: Service): ServiceView => ({
  id: row.id,
  code: row.code,
  domain: row.domain,
  title: row.title,
  subtitle: row.subtitle,
  description: row.description,
  includedAreas: row.includedAreas,
  basePrice: row.basePrice,
  durationMin: row.durationMin,
  responseLabel: row.responseLabel,
  demandLabel: row.demandLabel,
});

export const toAddOnView = (row: AddOn): AddOnView => ({
  id: row.id,
  code: row.code,
  label: row.label,
  price: row.price,
});

export const toVoucherView = (row: Voucher): VoucherView => ({
  code: row.code,
  discountType: row.discountType,
  value: row.value,
  maxDiscount: row.maxDiscount,
  minOrder: row.minOrder,
  endsAt: row.endsAt.toISOString(),
});

export const toRepairUrgencyView = (row: RepairUrgency): RepairUrgencyView => ({
  id: row.id,
  code: row.code,
  label: row.label,
  fee: row.fee,
  etaLabel: row.etaLabel,
});

/** Typed view over the key/value settings table. */
export interface PricingSettings {
  platformFee: number;
  repairDiagnosticFee: number;
  repairWarrantyRateBp: number;
  repairWarrantyDays: number;
}

export const toPricingSettings = (rows: CatalogSetting[]): PricingSettings => {
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const required = (key: CatalogSetting['key']): number => {
    const value = byKey.get(key);
    if (value === undefined) throw new Error(`Catalog setting ${key} is missing; run the seed`);
    return value;
  };
  return {
    platformFee: required('PLATFORM_FEE'),
    repairDiagnosticFee: required('REPAIR_DIAGNOSTIC_FEE'),
    repairWarrantyRateBp: required('REPAIR_WARRANTY_RATE_BP'),
    repairWarrantyDays: required('REPAIR_WARRANTY_DAYS'),
  };
};

export const toBookingOptions = (
  settings: PricingSettings,
  addOns: AddOn[],
  vouchers: Voucher[],
): BookingOptionsResponse => ({
  platformFee: settings.platformFee,
  addOns: addOns.map(toAddOnView),
  vouchers: vouchers.map(toVoucherView),
});

export const toRepairOptions = (
  settings: PricingSettings,
  urgencies: RepairUrgency[],
  rooms: RepairRoom[],
): RepairOptionsResponse => ({
  diagnosticFee: settings.repairDiagnosticFee,
  warrantyRateBp: settings.repairWarrantyRateBp,
  warrantyDays: settings.repairWarrantyDays,
  urgencyLevels: urgencies.map(toRepairUrgencyView),
  rooms: rooms.map((r) => r.label),
});
