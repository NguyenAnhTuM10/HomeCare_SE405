import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { DeviceInput, DeviceUpdateInput, DeviceView } from '@homecare/shared';
import { CurrentUser, Roles, type AuthenticatedUser } from '../../identity';
import { DeviceInputDto, DeviceUpdateDto } from '../dto/device.dto';
import { ProfileService } from '../service/profile.service';

/**
 * HC-23: thiết bị trong nhà của chính khách hàng. Client không gửi được health/status/energy;
 * schema `.strict()` từ chối các trường đó để server luôn tính sức khỏe (ACC-5).
 */
@Roles('CUSTOMER')
@ApiTags('profile')
@ApiBearerAuth()
@Controller('devices')
export class DeviceController {
  constructor(private readonly profile: ProfileService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser): Promise<DeviceView[]> {
    return this.profile.listDevices(user.id);
  }

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: DeviceInputDto,
  ): Promise<DeviceView> {
    return this.profile.createDevice(user, body as DeviceInput);
  }

  @Put(':deviceId')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
    @Body() body: DeviceUpdateDto,
  ): Promise<DeviceView> {
    return this.profile.updateDevice(user, deviceId, body as DeviceUpdateInput);
  }
}
