/**
 * Layer DTO HC-36: chuyển schema dùng chung thành DTO cho PaymentsController.
 * Global ZodValidationPipe chặn giá, trạng thái và URL tùy ý theo PAY-7.
 */
import { createPaymentSchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class CreatePaymentDto extends createZodDto(createPaymentSchema) {}
