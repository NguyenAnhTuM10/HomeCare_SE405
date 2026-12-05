import { z } from 'zod';

export const technicianBookingStatusSchema = z.enum([
  'ASSIGNED',
  'EN_ROUTE',
  'ARRIVED',
  'IN_PROGRESS',
  'WORK_DONE',
  'COMPLETED',
  'CANCELLED',
]);
export type TechnicianBookingStatus = z.infer<typeof technicianBookingStatusSchema>;

/** Technician job-list filters. Unknown keys are rejected at the API boundary. */
export const technicianJobsQuerySchema = z
  .object({
    status: z.union([z.literal('OFFERED'), technicianBookingStatusSchema]).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(25),
    /** Booking id of the last item from the previous page. */
    cursor: z.uuid().optional(),
  })
  .strict();
export type TechnicianJobsQuery = z.infer<typeof technicianJobsQuerySchema>;

/** Public response contract intentionally has no phone/email fields. */
export const technicianJobSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    status: z.union([z.literal('OFFERED'), technicianBookingStatusSchema]),
    scheduledStart: z.iso.datetime(),
    scheduledEnd: z.iso.datetime(),
    serviceName: z.string(),
    distanceM: z.number().nonnegative().nullable(),
    offerExpiresAt: z.iso.datetime().nullable(),
    customer: z
      .object({
        fullName: z.string().nullable(),
        ward: z.string().nullable(),
        district: z.string().nullable(),
        address: z
          .object({
            label: z.string().optional(),
            line1: z.string().optional(),
            ward: z.string().optional(),
            district: z.string().optional(),
            city: z.string().optional(),
          })
          .strict()
          .nullable(),
      })
      .strict(),
  })
  .strict();
export type TechnicianJob = z.infer<typeof technicianJobSchema>;

export const technicianDispatchSuspensionEventSchema = z
  .object({
    technicianId: z.uuid(),
    /** Monotonic sequence from the suspension ledger prevents stale event replay. */
    version: z.number().int().positive(),
    reason: z.string().max(500).optional(),
  })
  .strict();
export type TechnicianDispatchSuspensionEvent = z.infer<
  typeof technicianDispatchSuspensionEventSchema
>;
