import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { TechnicianJob, TechnicianJobsQuery } from '@homecare/shared';
import { technicianJobsQuerySchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { CurrentUser, Roles } from '../identity';
import type { AuthenticatedUser } from '../identity';
import { TechnicianService } from './technician.service';

class TechnicianJobsQueryDto extends createZodDto(technicianJobsQuerySchema) {}

@ApiTags('technician')
@ApiBearerAuth()
@Roles('TECHNICIAN')
@Controller('technician')
export class TechnicianController {
  constructor(private readonly technicians: TechnicianService) {}

  @Get('jobs')
  jobs(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: TechnicianJobsQueryDto,
  ): Promise<TechnicianJob[]> {
    return this.technicians.jobs(user.id, query as TechnicianJobsQuery);
  }
}
