import {
  adminLedgerQuerySchema,
  adminPaymentEventsQuerySchema,
  adminPaymentsQuerySchema,
  adminRefundsQuerySchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class AdminPaymentsQueryDto extends createZodDto(adminPaymentsQuerySchema) {}
export class AdminPaymentEventsQueryDto extends createZodDto(adminPaymentEventsQuerySchema) {}
export class AdminRefundsQueryDto extends createZodDto(adminRefundsQuerySchema) {}
export class AdminLedgerQueryDto extends createZodDto(adminLedgerQuerySchema) {}
