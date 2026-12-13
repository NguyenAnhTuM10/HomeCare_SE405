import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ProfileOptionsResponse, ProfileUpdateInput, ProfileView } from '@homecare/shared';
import { Authenticated, CurrentUser } from '../../identity';
import type { AuthenticatedUser } from '../../identity';
import { ProfileUpdateDto } from '../dto/profile.dto';
import { ProfileService } from '../service/profile.service';

/**
 * HC-21: hồ sơ của chính người gọi. Mọi vai trò đều xem/sửa được tên và số điện thoại của mình;
 * email là định danh đăng nhập nên không đổi ở đây (xem ProfileService.updateProfile).
 */
@Authenticated()
@ApiTags('profile')
@ApiBearerAuth()
@Controller()
export class ProfileController {
  constructor(private readonly profile: ProfileService) {}

  @Get('profile')
  getProfile(@CurrentUser() user: AuthenticatedUser): Promise<ProfileView> {
    return this.profile.getProfile(user.id);
  }

  @Put('profile')
  updateProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ProfileUpdateDto,
  ): Promise<ProfileView> {
    return this.profile.updateProfile(user, body as ProfileUpdateInput);
  }

  /** Nhãn hiển thị của tùy chọn thông báo; lựa chọn bật/tắt thuộc notifications (HC-44). */
  @Get('profile-options')
  getOptions(): ProfileOptionsResponse {
    return this.profile.getOptions();
  }
}
