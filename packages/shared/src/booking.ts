/**
 * Hợp đồng sự kiện `booking.status_changed` (HC-18, PR #36): server (outbox) và client/worker dùng chung schema này.
 * `.strict()` = có trường lạ là từ chối, nên không ai lén nhét dữ liệu ngoài hợp đồng vào sự kiện.
 */
import { z } from 'zod';
import { BookingStatus, CancelReasonCode } from './enums';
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
