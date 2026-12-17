import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type {
  DeviceMaintenanceView,
  DeviceQrLookupView,
  DeviceView,
  TechnicianDeviceCreateInput,
  TechnicianDeviceUpdateInput,
} from '@homecare/shared';
import { CurrentUser, Roles, type AuthenticatedUser } from '../../identity';
import { TechnicianDeviceCreateDto, TechnicianDeviceUpdateDto } from '../dto/device.dto';
import { ProfileService } from '../service/profile.service';

/**
 * HC-50: tem QR thiết bị, lịch sử chăm sóc theo thiết bị và đăng ký/sửa thiết bị bởi KTV.
 * - Chủ máy xem được thiết bị của mình; KTV chỉ xem khi đang có job với khách đó.
 * - KTV chỉ đăng ký/sửa thiết bị khi booking với khách đó đang ARRIVED/IN_PROGRESS (ACC-4).
 */
@ApiTags('profile')
@ApiBearerAuth()
@Controller()
export class DeviceAccessController {
  constructor(private readonly profile: ProfileService) {}

  @Roles('CUSTOMER', 'TECHNICIAN')
  @Get('devices/qr/:qrToken')
  lookupByQr(
    @CurrentUser() user: AuthenticatedUser,
    @Param('qrToken') qrToken: string,
  ): Promise<DeviceQrLookupView> {
    return this.profile.lookupDeviceByQr(user, qrToken);
  }

  @Roles('CUSTOMER', 'TECHNICIAN')
  @Get('devices/:deviceId/history')
  history(
    @CurrentUser() user: AuthenticatedUser,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
  ): Promise<DeviceMaintenanceView[]> {
    return this.profile.getDeviceMaintenance(user, deviceId);
  }

  @Roles('TECHNICIAN')
  @Post('technician/devices')
  createForTechnician(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: TechnicianDeviceCreateDto,
  ): Promise<DeviceView> {
    return this.profile.registerDeviceForTechnician(user, body as TechnicianDeviceCreateInput);
  }

  @Roles('TECHNICIAN')
  @Put('technician/devices/:deviceId')
  updateForTechnician(
    @CurrentUser() user: AuthenticatedUser,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
    @Body() body: TechnicianDeviceUpdateDto,
  ): Promise<DeviceView> {
    return this.profile.updateDeviceForTechnician(
      user,
      deviceId,
      body as TechnicianDeviceUpdateInput,
    );
  }
}
