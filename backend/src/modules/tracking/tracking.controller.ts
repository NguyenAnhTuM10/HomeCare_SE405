import { Controller, Get, Header, Param, ParseUUIDPipe } from '@nestjs/common';
import { CurrentUser, Roles, type AuthenticatedUser } from '../identity';
import { TrackingService } from './tracking.service';

@Controller('admin')
export class LiveController {
  constructor(private readonly tracking: TrackingService) {}
  @Get('live')
  @Roles('ADMIN')
  @Header('Cache-Control', 'private, no-store')
  live() {
    return this.tracking.live();
  }
}

@Controller('bookings')
export class TrackingController {
  constructor(private readonly tracking: TrackingService) {}
  @Get(':id/tracking')
  @Roles('CUSTOMER')
  @Header('Cache-Control', 'private, no-store')
  snapshot(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.tracking.snapshot(id, user.id);
  }
}
