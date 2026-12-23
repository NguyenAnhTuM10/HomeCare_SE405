/**
 * Layer controller (HC-33): nhận yêu cầu đặt lịch, xem danh sách và chi tiết từ khách đã xác thực.
 * HC-121: đọc checklist của lịch cho khách chủ đơn, KTV được gán và admin.
 * Gọi BookingCommandService hoặc BookingQueryService sau khi Nest kiểm quyền và đầu vào.
 */
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type {
  BookingCancellationResult,
  BookingDetail,
  BookingListResponse,
  BookingRescheduleResult,
} from '@homecare/shared';
import { Idempotent } from '../../../common/http/idempotency';
import { CurrentUser, Roles, type AuthenticatedUser } from '../../identity';
import {
  BookingChecklistResponseDto,
  CancelBookingRequestDto,
  CreateBookingRequestDto,
  ListBookingsQueryDto,
  RescheduleBookingRequestDto,
} from '../dto/booking.dto';
import { BookingCommandService } from '../service/booking-command.service';
import { BookingQueryService } from '../service/booking-query.service';
import { BookingTransitionService } from '../service/booking-transition.service';

import { FileInterceptor } from '@nestjs/platform-express';
import { UseInterceptors, UploadedFile, StreamableFile, Header } from '@nestjs/common';
import { technicianReportPhotoMaxBytes } from '@homecare/shared';
import {
  finishInspectionSchema,
  repairProposalSchema,
  repairDecisionSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { RepairQuoteService } from '../service/repair-quote.service';
import { BookingReviewService } from '../service/booking-review.service';
import { bookingReviewSchema } from '@homecare/shared';
class FinishInspectionDto extends createZodDto(finishInspectionSchema) {}
class ReviewDto extends createZodDto(bookingReviewSchema) {}
class ProposalDto extends createZodDto(repairProposalSchema) {}
class DecisionDto extends createZodDto(repairDecisionSchema) {}
/** Spring: @RestController. Đường đi: HTTP → đây → các service đặt lịch, tra cứu, chuyển trạng thái, báo giá và đánh giá. */
@ApiTags('booking')
@ApiBearerAuth()
@Controller('bookings')
export class BookingController {
  @Get(':id/quotes')
  @Roles('CUSTOMER')
  quotes(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.estimates.list(id, user.id);
  }
  @Post(':id/quote-photos')
  @Roles('TECHNICIAN')
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: technicianReportPhotoMaxBytes, files: 1, fields: 0 },
    }),
  )
  upload(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.estimates.upload(id, user.id, file?.buffer);
  }
  @Get(':id/quotes/:quoteId/photos/:photoId')
  @Roles('CUSTOMER')
  @Header('Cache-Control', 'private, no-store')
  async photo(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('quoteId', ParseUUIDPipe) quoteId: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
  ) {
    return new StreamableFile(await this.estimates.photo(id, user.id, quoteId, photoId), {
      type: 'image/jpeg',
    });
  }
  @Post(':id/quotes')
  @Roles('TECHNICIAN')
  @Idempotent('booking:quote')
  propose(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ProposalDto,
  ) {
    return this.estimates.propose(id, user.id, body);
  }
  @Post(':id/quotes/:quoteId/decision')
  @HttpCode(200)
  @Roles('CUSTOMER')
  @Idempotent('booking:decision')
  decide(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('quoteId', ParseUUIDPipe) quoteId: string,
    @Body() body: DecisionDto,
  ) {
    return this.estimates.decide(id, user.id, quoteId, body.approved);
  }
  @Post(':id/finish-inspection')
  @Roles('TECHNICIAN')
  @Idempotent('booking:inspection')
  async finish(
    @Body() body: FinishInspectionDto,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { status, version } = await this.transitions.transition(
      id,
      'WORK_DONE',
      { kind: 'TECHNICIAN', id: user.id },
      { checkedItems: body.checkedItems },
    );
    return { status, version };
  }
  @Post(':id/review')
  @Roles('CUSTOMER')
  @Idempotent('booking:review')
  review(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReviewDto,
  ) {
    return this.reviews.submit(id, user.id, body);
  }

  constructor(
    private readonly reviews: BookingReviewService,
    private readonly estimates: RepairQuoteService,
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

  // HC-121: lấy vai trò và ID từ JWT để service lọc quyền trên từng lịch.
  @Get(':id/checklist')
  @Roles('CUSTOMER', 'TECHNICIAN', 'ADMIN')
  @ApiOkResponse({ type: BookingChecklistResponseDto })
  getChecklist(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<BookingChecklistResponseDto> {
    return this.queries.getChecklist(id, user);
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
