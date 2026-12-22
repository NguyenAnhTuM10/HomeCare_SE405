import { confirmManualRefundSchema, createRefundSchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class CreateRefundDto extends createZodDto(createRefundSchema) {}

// HC-127: xác nhận khoản hoàn đã chuyển khoản ngoài cổng.
export class ConfirmManualRefundDto extends createZodDto(confirmManualRefundSchema) {}
