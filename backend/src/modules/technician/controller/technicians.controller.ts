import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { TechnicianPublic, TechniciansQuery } from '@homecare/shared';
import { techniciansQuerySchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { Roles } from '../../identity';
import { TechnicianDirectoryService } from '../service/technician-directory.service';

class TechniciansQueryDto extends createZodDto(techniciansQuerySchema) {}

@ApiTags('technicians')
@ApiBearerAuth()
@Roles('CUSTOMER', 'ADMIN')
@Controller()
export class TechniciansController {
  constructor(private readonly technicians: TechnicianDirectoryService) {}

  @Get('technicians')
  list(@Query() query: TechniciansQueryDto): Promise<TechnicianPublic[]> {
    return this.technicians.listPublicTechnicians(query as TechniciansQuery);
  }
}
