/**
 * Layer DTO HC-105: gắn schema tiền mặt dùng chung vào route thu tiền của PaymentsController.
 * Global ZodValidationPipe bảo vệ hợp đồng PAY-6, chặn số tiền và trường lạ.
 */
import { collectCashPaymentSchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class CollectCashPaymentDto extends createZodDto(collectCashPaymentSchema) {}
