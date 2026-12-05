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

export const techniciansQuerySchema = z
  .object({
    skill: z.enum(['CLEANING', 'REPAIR', 'APPLIANCE']).optional(),
    area: z.string().trim().min(1).max(120).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(25),
  })
  .strict();
export type TechniciansQuery = z.infer<typeof techniciansQuerySchema>;

export const technicianAvailabilityQuerySchema = z
  .object({
    serviceId: z.uuid(),
    area: z.string().trim().min(1).max(120),
    scheduledStart: z.iso.datetime({ offset: true }),
  })
  .strict();
export type TechnicianAvailabilityQuery = z.infer<typeof technicianAvailabilityQuerySchema>;

export const technicianPublicSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    domains: z.array(z.enum(['CLEANING', 'REPAIR', 'APPLIANCE'])),
    specialty: z.string(),
    distance: z.string().nullable(),
    area: z.string(),
    experience: z.string(),
    jobs: z.number().int().nonnegative(),
    skills: z.array(z.enum(['CLEANING', 'REPAIR', 'APPLIANCE'])),
    serviceAreas: z.array(z.string()),
    experienceYears: z.number().int().nonnegative(),
    rating: z.number().min(0).max(5),
    completedJobs: z.number().int().nonnegative(),
  })
  .strict();
export type TechnicianPublic = z.infer<typeof technicianPublicSchema>;

export const technicianAvailabilitySchema = z
  .object({
    serviceId: z.uuid(),
    area: z.string(),
    time: z.string(),
    scheduledStart: z.iso.datetime(),
    scheduledEnd: z.iso.datetime(),
    eligibleTechnicianIds: z.array(z.uuid()),
    bookedTechnicians: z.array(z.string()),
    capacity: z.number().int().nonnegative(),
    available: z.boolean(),
  })
  .strict();
export type TechnicianAvailability = z.infer<typeof technicianAvailabilitySchema>;
