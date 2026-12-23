import { Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Roles, type AuthenticatedUser } from '../../identity';
import { BookingTransitionService } from '../service/booking-transition.service';

/** Spring: @RestController. Đường đi: quản trị viên → đây → BookingTransitionService để xác nhận KTV đã đến. */
@ApiTags('admin manual arrivals')
@ApiBearerAuth()
@Controller('admin/bookings')
export class AdminManualArrivalController {
  constructor(private readonly transitions: BookingTransitionService) {}

  @Get('manual-arrivals')
  @Roles('ADMIN')
  listPending() {
    return this.transitions.listPendingManualArrivals();
  }

  @Put(':bookingId/manual-arrivals/:historyId/approval')
  @Roles('ADMIN')
  @HttpCode(HttpStatus.NO_CONTENT)
  approve(
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Param('historyId', ParseUUIDPipe) historyId: string,
    @CurrentUser() admin: AuthenticatedUser,
  ): Promise<void> {
    return this.transitions.approveManualArrival(bookingId, historyId, admin.id);
  }
}
