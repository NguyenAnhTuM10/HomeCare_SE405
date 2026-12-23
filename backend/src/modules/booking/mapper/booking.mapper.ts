/**
 * Layer mapper (HC-33): Mapper thuần chuyển dòng booking và thông tin catalog thành response.
 * BookingCommandService dùng kiểu chi tiết, BookingQueryService dùng kiểu chi tiết và thẻ lịch.
 */
import {
  reviewDetailsSchema,
  bookingAddressFieldsSchema,
  type BookingDetail,
  type BookingListItem,
} from '@homecare/shared';
import { isFreeRedo } from '../domain/booking.state';
import type { BookingDetailRow, BookingListRow } from '../repository/booking.repository';

// Dùng chung cách đổi thời điểm sang UTC, đọc snapshot cũ và lấy tổng tiền đã chốt (luồng mục 3).
function toBookingSummary(row: BookingListRow, service: BookingDetail['service']) {
  const address = bookingAddressFieldsSchema.safeParse(row.addressSnapshot);

  return {
    id: row.id,
    code: row.code,
    status: row.status,
    paymentStatus: row.paymentStatus,
    service,
    scheduledStart: row.scheduledStart.toISOString(),
    scheduledEnd: row.scheduledEnd.toISOString(),
    address: address.data,
    total: row.total,
    createdAt: row.createdAt.toISOString(),
  };
}

// Thẻ lịch chỉ dùng hai trường từ snapshot, giữ null ổn định khi booking cũ thiếu dữ liệu.
export function toBookingListItem(
  row: BookingListRow,
  service: BookingListItem['service'],
): BookingListItem {
  const { address, ...summary } = toBookingSummary(row, service);
  return {
    ...summary,
    address: { label: address?.label ?? null, line1: address?.line1 ?? null },
  };
}

export function toBookingDetail(
  row: BookingDetailRow,
  service: BookingDetail['service'],
  technician: BookingDetail['technician'] = null,
): BookingDetail {
  const { address, ...summary } = toBookingSummary(row, service);

  return {
    ...summary,
    technician,
    warrantyRedo: isFreeRedo(row),
    review: row.review
      ? {
          stars: row.review.stars,
          details:
            row.review.details == null ? undefined : reviewDetailsSchema.parse(row.review.details),
          comment: row.review.comment ?? undefined,
        }
      : null,
    // Chi tiết thêm tọa độ đã lưu và phân rã giá G, F, D cùng giá add-on (luồng mục 3).
    addressSnapshot: { ...address, lat: row.lat, lng: row.lng },
    addOns: row.addOns.map(({ addOnId, price }) => ({ addOnId, price })),
    serviceAmount: row.subtotal,
    platformFee: row.platformFee,
    discount: row.discount,
    voucherCode: row.voucherCode,
    deviceId: row.deviceId,
    note: row.note,
  };
}
