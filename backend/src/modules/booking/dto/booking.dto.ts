/**
 * Layer DTO (HC-33): bọc hợp đồng dùng chung để ZodValidationPipe kiểm body và query cho BookingController.
 * Schema strict nằm trong packages/shared theo CLAUDE.md quy tắc 4.
 */
import { createBookingRequestSchema, listBookingsQuerySchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class CreateBookingRequestDto extends createZodDto(createBookingRequestSchema) {}

// DTO giữ mặc định và bộ lọc của app đồng nhất với quy tắc kiểm query ở HTTP.
export class ListBookingsQueryDto extends createZodDto(listBookingsQuerySchema) {}
