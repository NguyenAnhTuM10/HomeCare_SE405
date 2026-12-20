/**
 * Layer DTO (HC-63): bọc zod schema `.strict()` trong packages/shared thành DTO cho controller (createZodDto).
 * ZodValidationPipe toàn cục từ chối body/query thừa trường.
 */
import {
  createDisputeSchema,
  decideCashSchema,
  disputeListQuerySchema,
  rejectDisputeSchema,
  resolveDisputeSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class CreateDisputeDto extends createZodDto(createDisputeSchema) {}
export class DisputeListQueryDto extends createZodDto(disputeListQuerySchema) {}
export class ResolveDisputeDto extends createZodDto(resolveDisputeSchema) {}
export class RejectDisputeDto extends createZodDto(rejectDisputeSchema) {}
export class DecideCashDto extends createZodDto(decideCashSchema) {}
