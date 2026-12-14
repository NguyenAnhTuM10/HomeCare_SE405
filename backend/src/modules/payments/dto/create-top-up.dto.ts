import { createZodDto } from 'nestjs-zod';
import { createTopUpSchema } from '@homecare/shared';

export class CreateTopUpDto extends createZodDto(createTopUpSchema) {}
