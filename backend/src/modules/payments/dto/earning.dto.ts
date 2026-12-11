/**
 * Layer DTO HC-57: nối schema strict xác nhận hài lòng với PaymentsController.
 * Global ZodValidationPipe giữ hợp đồng chỉ nhận bookingId theo CLAUDE.md quy tắc 4.
 */
import { confirmSatisfactionSchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class ConfirmSatisfactionDto extends createZodDto(confirmSatisfactionSchema) {}
