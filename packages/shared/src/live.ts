import { z } from 'zod';
export const liveTechniciansSchema = z.array(
  z
    .object({
      code: z.string(),
      name: z.string(),
      status: z.enum(['EN_ROUTE', 'IN_PROGRESS']),
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      recordedAt: z.string().datetime(),
    })
    .strict(),
);
export type LiveTechnician = z.infer<typeof liveTechniciansSchema>[number];
