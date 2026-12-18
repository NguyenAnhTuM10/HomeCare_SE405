import type {
  BookingReview,
  BookingCancellationResult,
  BookingDetail,
  BookingListResponse,
  BookingPaymentResponse,
  BookingRescheduleResult,
} from '@homecare/shared';
import { api } from '@/lib/api-client';
import type { ScheduleTab } from './schedule-state';

export function listMyBookings(tab: ScheduleTab, cursor?: string) {
  const query = new URLSearchParams({ tab });
  if (cursor) query.set('cursor', cursor);
  return api<BookingListResponse>(`/bookings?${query}`);
}

export function getMyBooking(id: string) {
  return api<BookingDetail>(`/bookings/${encodeURIComponent(id)}`);
}

export function getBookingPayment(id: string) {
  return api<BookingPaymentResponse>(`/payments/booking/${encodeURIComponent(id)}`);
}

export function cancelMyBooking(id: string, reason: string, key: string) {
  return api<BookingCancellationResult>(`/bookings/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    body: reason.trim() ? { reason: reason.trim() } : {},
    idempotencyKey: key,
  });
}

export function rescheduleMyBooking(id: string, scheduledStart: string, key: string) {
  return api<BookingRescheduleResult>(`/bookings/${encodeURIComponent(id)}/reschedule`, {
    method: 'POST',
    body: { scheduledStart },
    idempotencyKey: key,
  });
}

export function confirmBookingSatisfaction(id: string, key: string) {
  return api<unknown>('/payments/earnings/confirm-satisfaction', {
    method: 'POST',
    body: { bookingId: id },
    idempotencyKey: key,
  });
}

export function reviewBooking(id: string, body: BookingReview, key: string) {
  return api<BookingReview>(`/bookings/${encodeURIComponent(id)}/review`, {
    method: 'POST',
    body,
    idempotencyKey: key,
  });
}
