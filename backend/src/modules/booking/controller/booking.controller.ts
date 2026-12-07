/**
 * Layer controller (HC-33): nhận yêu cầu đặt lịch, xem danh sách và chi tiết từ khách đã xác thực.
 * Gọi BookingCommandService hoặc BookingQueryService sau khi Nest kiểm quyền và đầu vào.
 */
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { BookingDetail, BookingListResponse } from '@homecare/shared';
import { Idempotent } from '../../../common/http/idempotency';
import { CurrentUser, Roles, type AuthenticatedUser } from '../../identity';
import { CreateBookingRequestDto, ListBookingsQueryDto } from '../dto/booking.dto';
import { BookingCommandService } from '../service/booking-command.service';
import { BookingQueryService } from '../service/booking-query.service';

@ApiTags('booking')
@ApiBearerAuth()
@Controller('bookings')
export class BookingController {
  constructor(
    private readonly commands: BookingCommandService,
    private readonly queries: BookingQueryService,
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
