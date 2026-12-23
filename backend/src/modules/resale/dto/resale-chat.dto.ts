/**
 * Layer DTO: nối schema shared của chat và trả giá với pipe kiểm body, query (spec §7).
 */
import {
  createResaleOfferSchema,
  markResaleReadSchema,
  resaleMessagesQuerySchema,
  resaleThreadsQuerySchema,
  sendResaleMessageSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export class ResaleThreadsQueryDto extends createZodDto(resaleThreadsQuerySchema) {}
export class ResaleMessagesQueryDto extends createZodDto(resaleMessagesQuerySchema) {}
export class SendResaleMessageDto extends createZodDto(sendResaleMessageSchema) {}
export class MarkResaleReadDto extends createZodDto(markResaleReadSchema) {}
// §6.9: kiểm khung giá bằng mã lỗi nghiệp vụ sau khi khóa tin.
export class CreateResaleOfferDto extends createZodDto(
  createResaleOfferSchema.extend({ amount: z.number().int() }),
) {}
