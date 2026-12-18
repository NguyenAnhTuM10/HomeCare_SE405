import {
  createSupportTicketSchema,
  sendSupportMessageSchema,
  supportMessagesQuerySchema,
  supportTicketsQuerySchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class CreateSupportTicketDto extends createZodDto(createSupportTicketSchema) {}
export class SupportTicketsQueryDto extends createZodDto(supportTicketsQuerySchema) {}
export class SendSupportMessageDto extends createZodDto(sendSupportMessageSchema) {}
export class SupportMessagesQueryDto extends createZodDto(supportMessagesQuerySchema) {}
