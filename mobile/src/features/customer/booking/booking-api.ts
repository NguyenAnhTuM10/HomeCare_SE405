import type {
  AddressInput,
  AddressView,
  BookingDetail,
  BookingOptionsResponse,
  CreateBookingRequest,
  QuoteRequest,
  QuoteResponse,
  RepairOptionsResponse,
  ServiceView,
  TechnicianAvailability,
  TechnicianAvailabilityQuery,
  TechnicianPublic,
} from '@homecare/shared';
import { api } from '@/lib/api-client';

export async function loadBookingCatalog() {
  const [services, options, repair] = await Promise.all([
    api<ServiceView[]>('/services'),
    api<BookingOptionsResponse>('/booking-options'),
    api<RepairOptionsResponse>('/repair-options'),
  ]);

  return { services, options, repair };
}

export function listBookingAddresses() {
  return api<AddressView[]>('/addresses');
}

export function saveBookingAddress(body: AddressInput) {
  return api<AddressView>('/addresses', { method: 'POST', body });
}

export async function loadTechnicianOptions(query: TechnicianAvailabilityQuery, skill: string) {
  const { area, serviceId, scheduledStart } = query;
  const availabilityQuery = new URLSearchParams({ area, serviceId, scheduledStart });
  const directoryQuery = new URLSearchParams({ area, skill, limit: '50' });
  const [availability, technicians] = await Promise.all([
    api<TechnicianAvailability>(`/technician-availability?${availabilityQuery.toString()}`),
    api<TechnicianPublic[]>(`/technicians?${directoryQuery.toString()}`),
  ]);

  return { availability, technicians };
}

export function getBookingQuote(body: QuoteRequest) {
  return api<QuoteResponse>('/quotes', { method: 'POST', body });
}

export function confirmBooking(body: CreateBookingRequest, idempotencyKey: string) {
  return api<BookingDetail>('/bookings', { method: 'POST', body, idempotencyKey });
}
