import {
  chatMessagesQuerySchema,
  markChatReadSchema,
  sendChatMessageSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class SendChatMessageDto extends createZodDto(sendChatMessageSchema) {}
export class ChatMessagesQueryDto extends createZodDto(chatMessagesQuerySchema) {}
export class MarkChatReadDto extends createZodDto(markChatReadSchema) {}
