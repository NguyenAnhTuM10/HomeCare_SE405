/**
 * Layer DTO (HC-33): bọc hợp đồng dùng chung để ZodValidationPipe kiểm body và query cho BookingController.
 * Schema strict nằm trong packages/shared theo CLAUDE.md quy tắc 4.
 */
import {
  cancelBookingRequestSchema,
  createBookingRequestSchema,
  listBookingsQuerySchema,
  rescheduleBookingRequestSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class CreateBookingRequestDto extends createZodDto(createBookingRequestSchema) {}

export class CancelBookingRequestDto extends createZodDto(cancelBookingRequestSchema) {}
export class RescheduleBookingRequestDto extends createZodDto(rescheduleBookingRequestSchema) {}

// DTO giữ mặc định và bộ lọc của app đồng nhất với quy tắc kiểm query ở HTTP.
export class ListBookingsQueryDto extends createZodDto(listBookingsQuerySchema) {}
