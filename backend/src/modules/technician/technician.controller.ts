import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { TechnicianJob, TechnicianJobsQuery } from '@homecare/shared';
import { technicianJobLocationSchema, technicianJobsQuerySchema } from '@homecare/shared';
import { technicianJobReportRequestSchema, technicianJobTransitionSchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { CurrentUser, Roles } from '../identity';
import type { AuthenticatedUser } from '../identity';
import { TechnicianService } from './technician.service';
import { TechnicianWorkflowService } from './technician-workflow.service';
import type {
  TechnicianJobActionResponse,
  TechnicianJobLocation,
  TechnicianJobReportRequest,
  TechnicianJobReportResponse,
  TechnicianJobTransition,
} from '@homecare/shared';

class TechnicianJobsQueryDto extends createZodDto(technicianJobsQuerySchema) {}
class TechnicianJobTransitionDto extends createZodDto(technicianJobTransitionSchema) {}
class TechnicianJobReportDto extends createZodDto(technicianJobReportRequestSchema) {}
class TechnicianJobLocationDto extends createZodDto(technicianJobLocationSchema) {}

@ApiTags('technician')
@ApiBearerAuth()
@Roles('TECHNICIAN')
@Controller('technician')
export class TechnicianController {
  constructor(
    private readonly technicians: TechnicianService,
    private readonly workflow: TechnicianWorkflowService,
  ) {}

  @Get('jobs')
  jobs(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: TechnicianJobsQueryDto,
  ): Promise<TechnicianJob[]> {
    return this.technicians.jobs(user.id, query as TechnicianJobsQuery);
  }

  @Put('jobs/:bookingId/status')
  transition(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() body: TechnicianJobTransitionDto,
  ): Promise<TechnicianJobActionResponse> {
    return this.workflow.transition(user.id, bookingId, body as TechnicianJobTransition);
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
}
