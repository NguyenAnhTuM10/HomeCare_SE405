import {
  assistantConversationsQuerySchema,
  assistantMessagesQuerySchema,
  sendAssistantMessageSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class SendAssistantMessageDto extends createZodDto(sendAssistantMessageSchema) {}
export class AssistantConversationsQueryDto extends createZodDto(
  assistantConversationsQuerySchema,
) {}
export class AssistantMessagesQueryDto extends createZodDto(assistantMessagesQuerySchema) {}
