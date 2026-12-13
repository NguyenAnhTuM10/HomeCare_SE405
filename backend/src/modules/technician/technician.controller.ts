import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { TechnicianJob, TechnicianJobsQuery } from '@homecare/shared';
import { technicianJobsQuerySchema } from '@homecare/shared';
import { technicianJobReportRequestSchema, technicianJobTransitionSchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { CurrentUser, Roles } from '../identity';
import type { AuthenticatedUser } from '../identity';
import { TechnicianService } from './technician.service';
import { TechnicianWorkflowService } from './technician-workflow.service';
import type {
  TechnicianJobActionResponse,
  TechnicianJobReportRequest,
  TechnicianJobReportResponse,
  TechnicianJobTransition,
} from '@homecare/shared';

class TechnicianJobsQueryDto extends createZodDto(technicianJobsQuerySchema) {}
class TechnicianJobTransitionDto extends createZodDto(technicianJobTransitionSchema) {}
class TechnicianJobReportDto extends createZodDto(technicianJobReportRequestSchema) {}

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

  @Get('jobs/:bookingId')
  job(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ): Promise<TechnicianJob> {
    return this.technicians.job(user.id, bookingId);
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
}
