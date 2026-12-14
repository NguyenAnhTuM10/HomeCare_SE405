import { createDebtCheckoutSchema, reportUncollectedSchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class ReportUncollectedDto extends createZodDto(reportUncollectedSchema) {}
export class CreateDebtCheckoutDto extends createZodDto(createDebtCheckoutSchema) {}
