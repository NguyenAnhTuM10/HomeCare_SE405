/**
 * Layer DTO HC-36: chuyển schema dùng chung thành DTO cho PaymentsController.
 * Global ZodValidationPipe chặn mọi trường ngoài bookingId theo PAY-7.
 */
import { createPaymentSchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class CreatePaymentDto extends createZodDto(createPaymentSchema) {}
