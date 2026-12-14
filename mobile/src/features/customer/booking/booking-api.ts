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

// Hỏi song song: khung giờ còn người rảnh không, và danh sách KTV đúng kỹ năng trong khu vực
// để khách chọn người ưu tiên. Danh sách này không bảo đảm người đó rảnh; điều phối mới quyết định.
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

// Tạo lịch là thao tác phát sinh tiền nên bắt buộc có Idempotency-Key.
export function confirmBooking(body: CreateBookingRequest, idempotencyKey: string) {
  return api<BookingDetail>('/bookings', { method: 'POST', body, idempotencyKey });
}
