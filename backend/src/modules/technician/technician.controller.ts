import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { TechnicianJob, TechnicianJobsQuery } from '@homecare/shared';
import { technicianJobLocationSchema, technicianJobsQuerySchema } from '@homecare/shared';
import { cancelBookingRequestSchema, technicianJobReportRequestSchema, technicianJobTransitionSchema } from '@homecare/shared';
import {
  technicianReportPhotoMaxBytes,
  technicianReportPhotoRequestSchema,
  technicianReportPhotoUploadQuerySchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { Idempotent } from '../../common/http/idempotency';
import { BookingTransitionService } from '../booking';
import { CurrentUser, Roles } from '../identity';
import type { AuthenticatedUser } from '../identity';
import { TechnicianService } from './technician.service';
import { TechnicianWorkflowService } from './technician-workflow.service';
import { ChatContactService } from '../support';
import type {
  BookingCancellationResult,
  TechnicianJobActionResponse,
  TechnicianJobLocation,
  TechnicianJobReportRequest,
  TechnicianJobReportResponse,
  TechnicianJobTransition,
  TechnicianReportPhotoRequest,
  TechnicianReportPhotoResponse,
  TechnicianReportPhotoUploadQuery,
} from '@homecare/shared';

class TechnicianJobsQueryDto extends createZodDto(technicianJobsQuerySchema) {}
class TechnicianJobTransitionDto extends createZodDto(technicianJobTransitionSchema) {}
class ReportNoShowDto extends createZodDto(cancelBookingRequestSchema) {}
class TechnicianJobReportDto extends createZodDto(technicianJobReportRequestSchema) {}
class TechnicianJobLocationDto extends createZodDto(technicianJobLocationSchema) {}
class TechnicianReportPhotoDto extends createZodDto(technicianReportPhotoRequestSchema) {}
class TechnicianReportPhotoUploadDto extends createZodDto(technicianReportPhotoUploadQuerySchema) {}

@ApiTags('technician')
@ApiBearerAuth()
@Roles('TECHNICIAN')
@Controller('technician')
export class TechnicianController {
  constructor(
    private readonly technicians: TechnicianService,
    private readonly workflow: TechnicianWorkflowService,
    private readonly contacts: ChatContactService,
    private readonly bookingTransitions: BookingTransitionService,
  ) {}

  @Get('jobs')
  jobs(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: TechnicianJobsQueryDto,
  ): Promise<TechnicianJob[]> {
    return this.technicians.jobs(user.id, query as TechnicianJobsQuery);
  }

  @Put('jobs/:bookingId/status')
  async transition(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() body: TechnicianJobTransitionDto,
  ): Promise<TechnicianJobActionResponse> {
    if (body.to === 'CANCELLED') {
      const { bookingId: id, status, version } = await this.reportNoShow(user, bookingId, body);
      return { bookingId: id, status, version };
    }
    return this.workflow.transition(user.id, bookingId, body as TechnicianJobTransition);
  }

  @Post('jobs/:bookingId/no-show')
  @HttpCode(200)
  @Idempotent('booking:no-show')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  async reportNoShow(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() body: ReportNoShowDto,
  ): Promise<BookingCancellationResult> {
    const id = bookingId.toLowerCase();
    const contactedAt = await this.contacts.latestTechnicianContactAt(id, user.id);
    return this.bookingTransitions.reportCustomerNoShow(id, user.id, contactedAt, body.reason);
  }

  @Post('jobs/:bookingId/report')
  report(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() body: TechnicianJobReportDto,
  ): Promise<TechnicianJobReportResponse> {
    return this.workflow.submitReport(user.id, bookingId, body as TechnicianJobReportRequest);
  }

  @Post('jobs/:bookingId/location')
  recordLocation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() body: TechnicianJobLocationDto,
  ): Promise<TechnicianJobActionResponse> {
    return this.workflow.recordLocation(user.id, bookingId, body as TechnicianJobLocation);
  }

  @Post('jobs/:bookingId/report/photos')
  issueReportPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() body: TechnicianReportPhotoDto,
  ): Promise<TechnicianReportPhotoResponse> {
    return this.workflow.issueReportPhoto(user.id, bookingId, body as TechnicianReportPhotoRequest);
  }

  @Put('jobs/:bookingId/report/photos/:photoId')
  @HttpCode(204)
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: technicianReportPhotoMaxBytes + 1, files: 1, fields: 0 },
    }),
  )
  uploadReportPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
    @Query() query: TechnicianReportPhotoUploadDto,
    @UploadedFile() file?: { buffer: Buffer },
  ): Promise<void> {
    return this.workflow.uploadReportPhoto(
      user.id,
      bookingId,
      photoId,
      query as TechnicianReportPhotoUploadQuery,
      file,
    );
  }
}
