/**
 * Tầng dữ liệu cho các màn người bán (spec mục 4.1, 5 và 6.4).
 * Kiểm tra hợp đồng resale và dùng phiên, multipart, Idempotency-Key của app.
 */
import {
  bookResaleInspectionResponseSchema,
  resaleListingListSchema,
  resaleListingSchema,
  resaleOptionsSchema,
  resalePhotoUploadSchema,
  type BookResaleInspectionInput,
  type CreateResaleListingInput,
  type HideResaleListingInput,
  type PublishResaleListingInput,
  type UpdateResaleListingInput,
} from '@homecare/shared';
import { nextScheduleAttempt, type ScheduleAttempt } from '../customer/schedule/schedule-state';
import { api, API_BASE_URL, ApiError, getAccessToken } from '../../lib/api-client';

const listingsPath = '/resale/my/listings';
const listingPath = (id: string) => listingsPath + '/' + encodeURIComponent(id);

export async function listListings() {
  return resaleListingListSchema.parse(await api(listingsPath));
}

export async function getListing(id: string) {
  return resaleListingSchema.parse(await api(listingPath(id)));
}

export async function createListing(body: CreateResaleListingInput) {
  return resaleListingSchema.parse(await api(listingsPath, { method: 'POST', body }));
}

export async function updateListing(id: string, body: UpdateResaleListingInput) {
  return resaleListingSchema.parse(await api(listingPath(id), { method: 'PATCH', body }));
}

export async function publishListing(id: string, body: PublishResaleListingInput) {
  return resaleListingSchema.parse(
    await api(listingPath(id) + '/publish', { method: 'POST', body }),
  );
}

export async function hideListing(id: string, body: HideResaleListingInput) {
  return resaleListingSchema.parse(await api(listingPath(id) + '/hide', { method: 'POST', body }));
}

export async function getInspectionOptions() {
  return resaleOptionsSchema.parse(await api('/resale/options'));
}

export async function uploadListingPhoto(body: FormData) {
  return resalePhotoUploadSchema.parse(await api('/resale/photos', { method: 'POST', body }));
}

// Mục 4.1: giữ khóa theo hồ sơ và body; API client tự đính kèm header như lịch thông thường.
export function makeInspectionRequest(
  previous: ScheduleAttempt | null,
  id: string,
  body: BookResaleInspectionInput,
  createKey: () => string,
) {
  return nextScheduleAttempt(previous, id, 'inspection', JSON.stringify(body), createKey);
}

export async function sendInspectionRequest(attempt: ScheduleAttempt) {
  return bookResaleInspectionResponseSchema.parse(
    await api(listingPath(attempt.bookingId) + '/inspections', {
      method: 'POST',
      body: JSON.parse(attempt.body) as BookResaleInspectionInput,
      idempotencyKey: attempt.key,
    }),
  );
}

// Ảnh riêng của người bán vẫn đi qua kiểm tra quyền như ảnh khiếu nại (spec mục 7).
export function listingPhotoSource(id: string, photoId: string) {
  const token = getAccessToken();
  return {
    uri:
      API_BASE_URL +
      '/resale/media/listing/' +
      encodeURIComponent(id) +
      '/' +
      encodeURIComponent(photoId),
    headers: token ? { Authorization: 'Bearer ' + token } : undefined,
  };
}

export function resaleError(cause: unknown) {
  return cause instanceof ApiError ? cause.message : 'Có lỗi xảy ra. Vui lòng thử lại.';
}
