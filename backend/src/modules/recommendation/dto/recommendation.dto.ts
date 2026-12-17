import { listRecommendationsQuerySchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class ListRecommendationsQueryDto extends createZodDto(listRecommendationsQuerySchema) {}
