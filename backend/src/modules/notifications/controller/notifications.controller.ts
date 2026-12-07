import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { NotificationPage, NotificationPreferences, UnreadCount } from '@homecare/shared';
import { Authenticated } from '../../../common/http/authenticated.decorator';
import { AuthenticatedUser, CurrentUser } from '../../identity';
import {
  ListNotificationsQueryDto,
  NotificationPreferencesDto,
  PushTokenDto,
} from '../dto/notifications.dto';
import { NotificationsService } from '../service/notifications.service';

/** Every role; the user and session always come from the access token. */
@Authenticated()
@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListNotificationsQueryDto,
  ): Promise<NotificationPage> {
    return this.notifications.list(user.id, query);
  }

  @Get('unread-count')
  async unreadCount(@CurrentUser() user: AuthenticatedUser): Promise<UnreadCount> {
    return { count: await this.notifications.unreadCount(user.id) };
  }

  @Post('read-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  markAllRead(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.notifications.markAllRead(user.id);
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  markRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    return this.notifications.markRead(user.id, id);
  }

  @Get('preferences')
  getPreferences(@CurrentUser() user: AuthenticatedUser): Promise<NotificationPreferences> {
    return this.notifications.getPreferences(user.id);
  }

  @Put('preferences')
  setPreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: NotificationPreferencesDto,
  ): Promise<NotificationPreferences> {
    return this.notifications.setPreferences(user.id, dto);
  }

  @Put('push-token')
  @HttpCode(HttpStatus.NO_CONTENT)
  registerPushToken(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: PushTokenDto,
  ): Promise<void> {
    return this.notifications.registerPushToken(user.id, user.sessionId, dto.token);
  }

  @Delete('push-token')
  @HttpCode(HttpStatus.NO_CONTENT)
  removePushToken(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.notifications.removePushToken(user.sessionId);
  }
}
