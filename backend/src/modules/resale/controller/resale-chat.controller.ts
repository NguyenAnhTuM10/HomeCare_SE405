/**
 * Layer controller: chat và trả giá giữa hai khách (spec §7). Mỗi route gọi đúng một hàm service.
 * Spring: @RestController. Đường đi: app khách → đây → ResaleChatService (nhắn tin) hoặc ResaleOfferService (trả
 * giá).
 * Luồng `accept` ở cuối file được vẽ đầy đủ trong docs/architecture/java-nest.md.
 */
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Idempotent } from '../../../common/http/idempotency';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import {
  CreateResaleOfferDto,
  MarkResaleReadDto,
  ResaleMessagesQueryDto,
  ResaleThreadsQueryDto,
  SendResaleMessageDto,
} from '../dto/resale-chat.dto';
import { ResaleChatService } from '../service/resale-chat.service';
import { ResaleOfferService } from '../service/resale-offer.service';

@ApiTags('resale')
@ApiBearerAuth()
@Roles('CUSTOMER')
@Controller('resale')
export class ResaleChatController {
  constructor(
    private readonly chats: ResaleChatService,
    private readonly offers: ResaleOfferService,
  ) {}

  @Post('listings/:id/thread')
  @HttpCode(200)
  open(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.chats.open(user.id, id);
  }

  @Get('threads')
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: ResaleThreadsQueryDto) {
    return this.chats.list(user.id, query);
  }

  @Get('unread')
  unread(@CurrentUser() user: AuthenticatedUser) {
    return this.chats.unread(user.id);
  }

  @Get('threads/:id')
  detail(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.chats.detail(user.id, id);
  }

  @Get('threads/:id/messages')
  messages(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: ResaleMessagesQueryDto,
  ) {
    return this.chats.messages(user.id, id, query);
  }

  // Gửi lại cùng `clientMessageId` nhận đúng tin cũ, nên luôn 200 thay vì 201.
  @Post('threads/:id/messages')
  @HttpCode(200)
  send(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: SendResaleMessageDto,
  ) {
    return this.chats.send(user.id, id, body);
  }

  @Post('threads/:id/read')
  @HttpCode(200)
  read(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: MarkResaleReadDto,
  ) {
    return this.chats.markRead(user.id, id, body.upToMessageId);
  }

  @Post('listings/:id/offers')
  @Idempotent('resale:offer')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  offer(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: CreateResaleOfferDto,
  ) {
    return this.offers.create(user.id, id, body);
  }

  @Post('offers/:id/accept')
  @HttpCode(200)
  accept(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.offers.answer(user.id, id, true);
  }

  @Post('offers/:id/decline')
  @HttpCode(200)
  decline(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.offers.answer(user.id, id, false);
  }
}
