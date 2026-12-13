import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type {
  AssistantConversation,
  AssistantConversationList,
  AssistantMessagePage,
  SendAssistantMessageResponse,
} from '@homecare/shared';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import {
  AssistantConversationsQueryDto,
  AssistantMessagesQueryDto,
  SendAssistantMessageDto,
} from '../dto/assistant.dto';
import { AssistantService } from '../service/assistant.service';

/** Layer controller (HC-53). The AI assistant is for customers only. */
@Roles('CUSTOMER')
@ApiTags('assistant')
@ApiBearerAuth()
@Controller('assistant/conversations')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Post()
  create(@CurrentUser() user: AuthenticatedUser): Promise<AssistantConversation> {
    return this.assistant.createConversation(user.id);
  }

  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: AssistantConversationsQueryDto,
  ): Promise<AssistantConversationList> {
    return this.assistant.listConversations(user.id, query);
  }

  @Get(':id/messages')
  listMessages(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: AssistantMessagesQueryDto,
  ): Promise<AssistantMessagePage> {
    return this.assistant.listMessages(user.id, id, query);
  }

  @Post(':id/messages')
  send(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SendAssistantMessageDto,
  ): Promise<SendAssistantMessageResponse> {
    return this.assistant.sendMessage(user.id, id, dto.text);
  }
}
