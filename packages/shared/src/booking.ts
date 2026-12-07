/**
 * Hợp đồng booking dùng chung cho app, HTTP API và worker (HC-18, HC-33).
 * DTO dùng schema đặt lịch, service dùng kiểu chi tiết và schema sự kiện để ghi outbox.
 */
import { z } from 'zod';
import { BookingPaymentStatus, BookingStatus, CancelReasonCode, type ServiceDomain } from './enums';
import { quoteRequestSchema } from './catalog';

// [QUAN TRỌNG] Dùng lại các lựa chọn báo giá. Schema strict chặn giá, trạng thái, chủ sở hữu
// và phương thức thanh toán gửi thêm (CLAUDE.md quy tắc 2, 4 và ADR-0009).
export const createBookingRequestSchema = quoteRequestSchema
  .extend({
    addressId: z.uuid(),
    scheduledStart: z.iso.datetime({ offset: true }),
    preferredTechnicianId: z.uuid().optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type CreateBookingRequest = z.infer<typeof createBookingRequestSchema>;

// Snapshot cũ có thể thiếu thông tin địa chỉ. Chỉ công bố các trường thuộc hợp đồng chi tiết.
export const bookingAddressFieldsSchema = z.object({
  id: z.uuid().optional(),
  label: z.string().optional(),
  line1: z.string().optional(),
  ward: z.string().nullable().optional(),
  district: z.string().optional(),
  city: z.string().optional(),
});
export type BookingAddressSnapshot = z.infer<typeof bookingAddressFieldsSchema> & {
  lat: number;
  lng: number;
};

export interface BookingDetail {
  id: string;
  code: string;
  status: BookingStatus;
  paymentStatus: BookingPaymentStatus;
  service: { id: string; title: string; domain: ServiceDomain };
  scheduledStart: string;
  scheduledEnd: string;
  addressSnapshot: BookingAddressSnapshot;
  addOns: Array<{ addOnId: string; price: number }>;
  // G, F, D và T là số nguyên VND chốt theo báo giá lúc đặt (luong-nghiep-vu mục 3).
  serviceAmount: number;
  platformFee: number;
  discount: number;
  total: number;
  voucherCode: string | null;
  note: string | null;
  createdAt: string;
}

// Mục 5.3: worker nhận định danh và khung giờ để điều phối, giữ địa chỉ ngoài sự kiện.
export const bookingCreatedSchema = z
  .object({
    bookingId: z.uuid(),
    customerId: z.uuid(),
    serviceId: z.uuid(),
    scheduledStart: z.iso.datetime(),
    scheduledEnd: z.iso.datetime(),
    preferredTechnicianId: z.uuid().nullable(),
  })
  .strict();
export type BookingCreated = z.infer<typeof bookingCreatedSchema>;

export const bookingStatusChangedSchema = z
  .object({
    bookingId: z.uuid(),
    from: z.enum(BookingStatus),
    to: z.enum(BookingStatus),
    actorId: z.uuid().nullable(),
    // actorId null khi SYSTEM (job/IPN/geofence) thực hiện.
    actorRole: z.enum(['CUSTOMER', 'TECHNICIAN', 'ADMIN', 'SYSTEM']),
    // version SAU khi chuyển (khóa lạc quan): consumer dùng để bỏ qua sự kiện cũ/đến muộn.
    version: z.number().int().positive(),
    technicianId: z.uuid().nullable(),
    customerId: z.uuid(),
    // Chỉ có khi to = CANCELLED.
    reasonCode: z.enum(CancelReasonCode).optional(),
  })
  .strict();
export type BookingStatusChanged = z.infer<typeof bookingStatusChangedSchema>;
