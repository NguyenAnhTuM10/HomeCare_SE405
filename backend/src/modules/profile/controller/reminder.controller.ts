import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ReminderCreateInput, ReminderUpdateInput, ReminderView } from '@homecare/shared';
import { CurrentUser, Roles, type AuthenticatedUser } from '../../identity';
import { ReminderCreateDto, ReminderUpdateDto } from '../dto/device.dto';
import { ProfileService } from '../service/profile.service';

/**
 * HC-23: nhắc bảo trì của chính khách hàng. `PATCH` chuyển PENDING -> SCHEDULED (kèm bookingId)
 * hoặc PENDING/SCHEDULED -> DONE; DONE là trạng thái cuối. `isOverdue` do server tính.
 */
@Roles('CUSTOMER')
@ApiTags('profile')
@ApiBearerAuth()
@Controller('reminders')
export class ReminderController {
  constructor(private readonly profile: ProfileService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser): Promise<ReminderView[]> {
    return this.profile.listReminders(user.id);
  }

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ReminderCreateDto,
  ): Promise<ReminderView> {
    return this.profile.createReminder(user, body as ReminderCreateInput);
  }

  @Patch(':reminderId')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('reminderId', ParseUUIDPipe) reminderId: string,
    @Body() body: ReminderUpdateDto,
  ): Promise<ReminderView> {
    return this.profile.updateReminder(user, reminderId, body as ReminderUpdateInput);
  }
}
