import { demandHeatmapQuerySchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class DemandHeatmapQueryDto extends createZodDto(demandHeatmapQuerySchema) {}
