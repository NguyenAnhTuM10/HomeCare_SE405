import { adminKpiBookingsQuerySchema, adminKpiQuerySchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class AdminKpiQueryDto extends createZodDto(adminKpiQuerySchema) {}
export class AdminKpiBookingsQueryDto extends createZodDto(adminKpiBookingsQuerySchema) {}
