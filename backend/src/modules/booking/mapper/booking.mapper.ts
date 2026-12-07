/**
 * Layer mapper (HC-33): Mapper thuần chuyển booking và tóm tắt dịch vụ thành BookingDetail.
 * BookingCommandService và BookingQueryService dùng chung để hai response có cùng hợp đồng.
 */
import { bookingAddressFieldsSchema, type BookingDetail } from '@homecare/shared';
import type { BookingDetailRow } from '../repository/booking.repository';

export function toBookingDetail(
  row: BookingDetailRow,
  service: BookingDetail['service'],
): BookingDetail {
  // Snapshot JSON cũ có thể thiếu trường. Chỉ lấy các trường đã khai báo và dùng tọa độ đã lưu cùng booking.
  const address = bookingAddressFieldsSchema.safeParse(row.addressSnapshot);

  return {
    id: row.id,
    code: row.code,
    status: row.status,
    paymentStatus: row.paymentStatus,
    service,
    scheduledStart: row.scheduledStart.toISOString(),
    scheduledEnd: row.scheduledEnd.toISOString(),
    addressSnapshot: { ...address.data, lat: row.lat, lng: row.lng },
    // Chỉ xuất giá đã chốt của từng add-on và G, F, D, T đã lưu (mục 3).
    addOns: row.addOns.map(({ addOnId, price }) => ({ addOnId, price })),
    serviceAmount: row.subtotal,
    platformFee: row.platformFee,
    discount: row.discount,
    total: row.total,
    voucherCode: row.voucherCode,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  };
}
