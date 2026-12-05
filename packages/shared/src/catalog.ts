import { z } from 'zod';
import { ServiceDomain } from './enums';

/** `GET /services?domain=` — strict: unknown query params are rejected. */
export const listServicesQuerySchema = z
  .object({
    domain: z.enum(Object.values(ServiceDomain) as [ServiceDomain, ...ServiceDomain[]]).optional(),
  })
  .strict();
export type ListServicesQuery = z.infer<typeof listServicesQuerySchema>;

export type DiscountType = 'FIXED' | 'PERCENT';

/** Money is always Int VND. */
export interface ServiceView {
  id: string;
  code: string;
  domain: ServiceDomain;
  title: string;
  subtitle: string;
  description: string;
  includedAreas: string[];
  basePrice: number;
  durationMin: number;
  /** Typical arrival time, e.g. "30 phút" (repair services only) */
  responseLabel: string | null;
  /** Short demand badge, e.g. "Cao", "Định kỳ" */
  demandLabel: string | null;
}

export interface AddOnView {
  id: string;
  code: string;
  label: string;
  price: number;
}

/** Only what the app needs; usage counters and ids are never exposed. */
export interface VoucherView {
  code: string;
  discountType: DiscountType;
  value: number;
  maxDiscount: number | null;
  minOrder: number;
  endsAt: string;
}

export interface BookingOptionsResponse {
  /** Fixed platform service fee F, shown from the first quote */
  platformFee: number;
  addOns: AddOnView[];
  vouchers: VoucherView[];
}

export interface RepairUrgencyView {
  id: string;
  code: string;
  label: string;
  fee: number;
  etaLabel: string;
}

export interface RepairOptionsResponse {
  diagnosticFee: number;
  /** Warranty rate in basis points (800 = 8%) — integer to avoid float money maths */
  warrantyRateBp: number;
  warrantyDays: number;
  urgencyLevels: RepairUrgencyView[];
  rooms: string[];
}
