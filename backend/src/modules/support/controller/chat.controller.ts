import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ChatMessage, ChatMessagePage, ChatSummary, ChatUnreadCount } from '@homecare/shared';
import { Authenticated } from '../../../common/http/authenticated.decorator';
import { AuthenticatedUser, CurrentUser } from '../../identity';
import { ChatMessagesQueryDto, MarkChatReadDto, SendChatMessageDto } from '../dto/chat.dto';
import { ChatService } from '../service/chat.service';

/**
 * Layer controller (HC-45). Booking chat. Any role may call it, but only the booking's customer and its current technician
 * get an answer; everyone else gets NOT_FOUND.
 */
// Any signed-in role may call; access to the chat itself is decided per booking in the service
@Authenticated()
@ApiTags('chats')
@ApiBearerAuth()
@Controller('chats/:bookingId')
export class ChatController {
  constructor(private readonly chats: ChatService) {}

  @Get()
  getChat(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
  ): Promise<ChatSummary> {
    return this.chats.getChat(user.id, bookingId);
  }

  @Get('messages')
  listMessages(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Query() query: ChatMessagesQueryDto,
  ): Promise<ChatMessagePage> {
    return this.chats.listMessages(user.id, bookingId, query);
  }

  @Post('messages')
  send(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() dto: SendChatMessageDto,
  ): Promise<ChatMessage> {
    return this.chats.send(user.id, bookingId, dto.body);
  }

  @Post('read')
  @HttpCode(HttpStatus.OK)
  markRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() dto: MarkChatReadDto,
  ): Promise<ChatUnreadCount> {
    return this.chats.markRead(user.id, bookingId, dto.upToMessageId);
  }
}
