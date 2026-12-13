import type {
  AddressView,
  CreateBookingRequest,
  QuoteRequest,
  ServiceView,
} from '@homecare/shared';

export type BookingDomain = 'CLEANING' | 'REPAIR';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const VIETNAM_OFFSET_MS = 7 * HOUR_MS;
const MIN_LEAD_MS = 2 * HOUR_MS;
const MAX_LEAD_MS = 30 * DAY_MS;

const dateFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
});
const appointmentFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  dateStyle: 'short',
  timeStyle: 'short',
});
const currencyFormatter = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

export const formatBookingDay = (date: string) =>
  dateFormatter.format(new Date(`${date}T12:00:00+07:00`));
export const formatBookingTime = (instant: string) =>
  appointmentFormatter.format(new Date(instant));
export const formatBookingAmount = (amount: number) => currencyFormatter.format(amount);

export function getBookingDays(now: number) {
  const vietnamDay = new Date(now + VIETNAM_OFFSET_MS).toISOString().slice(0, 10);
  const dayStart = Date.parse(vietnamDay);
  return Array.from({ length: 31 }, (_, offset) =>
    new Date(dayStart + offset * DAY_MS).toISOString().slice(0, 10),
  );
}

export function getBookingSlots(day: string, now: number) {
  return Array.from({ length: 14 }, (_, index) => {
    const time = `${String(index + 7).padStart(2, '0')}:00`;
    const startsAt = new Date(`${day}T${time}:00+07:00`).toISOString();
    return { time, startsAt, available: isBookableTime(startsAt, now) };
  });
}

export function isBookableTime(startsAt: string, now: number) {
  const leadTime = Date.parse(startsAt) - now;
  return leadTime >= MIN_LEAD_MS && leadTime <= MAX_LEAD_MS;
}

export function formatBookingAddress(address: AddressView) {
  return [address.line1, address.ward, address.district, address.city].filter(Boolean).join(', ');
}

export function bookingArea(address: AddressView) {
  return address.district;
}

interface QuoteSelections {
  service: ServiceView;
  addOnIds: string[];
  urgencyId?: string;
  voucherCode: string;
}

export function toQuoteRequest({
  service,
  addOnIds,
  urgencyId,
  voucherCode,
}: QuoteSelections): QuoteRequest {
  const voucher = voucherCode.trim();
  return {
    serviceId: service.id,
    addOnIds: service.domain === 'CLEANING' ? [...addOnIds].sort() : [],
    urgencyId: service.domain === 'REPAIR' ? urgencyId : undefined,
    voucherCode: voucher || undefined,
  };
}

interface BookingSelections {
  quote: QuoteRequest;
  addressId: string;
  scheduledStart: string;
  preferredTechnicianId?: string;
  note: string;
}

export function toBookingRequest({
  quote,
  addressId,
  scheduledStart,
  preferredTechnicianId,
  note,
}: BookingSelections): CreateBookingRequest {
  return {
    ...quote,
    addressId,
    scheduledStart,
    preferredTechnicianId,
    note: note.trim() || undefined,
  };
}

export interface BookingAttempt {
  body: CreateBookingRequest;
  key: string;
}

export function bookingAttempt(
  previous: BookingAttempt | null,
  body: CreateBookingRequest,
  createKey: () => string,
): BookingAttempt {
  return previous && JSON.stringify(previous.body) === JSON.stringify(body)
    ? previous
    : { body, key: createKey() };
}
