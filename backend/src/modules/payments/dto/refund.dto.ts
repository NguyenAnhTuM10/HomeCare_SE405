import { createRefundSchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class CreateRefundDto extends createZodDto(createRefundSchema) {}
