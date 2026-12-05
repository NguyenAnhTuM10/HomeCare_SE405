import { z } from 'zod';
import { BookingStatus, CancelReasonCode } from './enums';
export const bookingStatusChangedSchema = z
  .object({
    bookingId: z.uuid(),
    from: z.enum(BookingStatus),
    to: z.enum(BookingStatus),
    actorId: z.uuid().nullable(),
    actorRole: z.enum(['CUSTOMER', 'TECHNICIAN', 'ADMIN', 'SYSTEM']),
    version: z.number().int().positive(),
    technicianId: z.uuid().nullable(),
    customerId: z.uuid(),
    reasonCode: z.enum(CancelReasonCode).optional(),
  })
  .strict();
export type BookingStatusChanged = z.infer<typeof bookingStatusChangedSchema>;
