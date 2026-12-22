import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { CustomerHomeOverview } from '@homecare/shared';
import { CurrentUser, Roles, type AuthenticatedUser } from '../../identity';
import { HomeOverviewService } from '../service/home-overview.service';

/** HC-98: trang chủ app khách — tổng quan tài khoản của chính khách đang đăng nhập. */
@Roles('CUSTOMER')
@ApiTags('profile')
@ApiBearerAuth()
@Controller('home')
export class HomeOverviewController {
  constructor(private readonly home: HomeOverviewService) {}

  @Get('overview')
  getOverview(@CurrentUser() user: AuthenticatedUser): Promise<CustomerHomeOverview> {
    return this.home.getOverview(user.id);
  }
}
