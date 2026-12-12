/**
 * Layer controller (HC-33): nhận yêu cầu đặt lịch, xem danh sách và chi tiết từ khách đã xác thực.
 * Gọi BookingCommandService hoặc BookingQueryService sau khi Nest kiểm quyền và đầu vào.
 */
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type {
  BookingCancellationResult,
  BookingDetail,
  BookingListResponse,
  BookingRescheduleResult,
} from '@homecare/shared';
import { Idempotent } from '../../../common/http/idempotency';
import { CurrentUser, Roles, type AuthenticatedUser } from '../../identity';
import {
  CancelBookingRequestDto,
  CreateBookingRequestDto,
  ListBookingsQueryDto,
  RescheduleBookingRequestDto,
} from '../dto/booking.dto';
import { BookingCommandService } from '../service/booking-command.service';
import { BookingQueryService } from '../service/booking-query.service';
import { BookingTransitionService } from '../service/booking-transition.service';

@ApiTags('booking')
@ApiBearerAuth()
@Controller('bookings')
export class BookingController {
  constructor(
    private readonly commands: BookingCommandService,
    private readonly queries: BookingQueryService,
    private readonly transitions: BookingTransitionService,
  ) {}

  // CLAUDE.md quy tắc 3 và 5: lấy chủ sở hữu từ JWT, dùng key để phát lại kết quả khi khách gửi lại.
  @Post()
  @Roles('CUSTOMER')
  @Idempotent('booking:create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CreateBookingRequestDto,
  ): Promise<BookingDetail> {
    return this.commands.create(user.id, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Roles('CUSTOMER')
  @Idempotent('booking:cancel')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CancelBookingRequestDto,
  ): Promise<BookingCancellationResult> {
    return this.transitions.cancelOwned(id.toLowerCase(), user.id, body.reason);
  }

  @Post(':id/reschedule')
  @HttpCode(200)
  @Roles('CUSTOMER')
  @Idempotent('booking:reschedule')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  reschedule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RescheduleBookingRequestDto,
  ): Promise<BookingRescheduleResult> {
    return this.transitions.rescheduleOwned(id.toLowerCase(), user.id, body.scheduledStart);
  }

  // CLAUDE.md quy tắc 3: lấy customerId từ JWT để khách chỉ đọc danh sách của mình.
  @Get()
  @Roles('CUSTOMER')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListBookingsQueryDto,
  ): Promise<BookingListResponse> {
    return this.queries.listOwned(user.id, query);
  }

  // UUID sai bị chặn ở biên; service dùng cả id và danh tính khách để kiểm sở hữu (chống IDOR).
  @Get(':id')
  @Roles('CUSTOMER')
  getDetail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<BookingDetail> {
    return this.queries.getOwnedDetail(id, user.id);
  }
}
