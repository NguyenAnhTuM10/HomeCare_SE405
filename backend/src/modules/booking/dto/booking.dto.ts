/**
 * Layer DTO (HC-33): bọc hợp đồng dùng chung để ZodValidationPipe kiểm body cho BookingController.
 * Schema strict nằm trong packages/shared theo CLAUDE.md quy tắc 4.
 */
import { createBookingRequestSchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class CreateBookingRequestDto extends createZodDto(createBookingRequestSchema) {}
