import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { techniciansQuerySchema } from '@homecare/shared';
import type { TechnicianPublic, TechniciansQuery } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { TechnicianService } from '../technician';

class TechniciansQueryDto extends createZodDto(techniciansQuerySchema) {}

@ApiTags('technicians')
@ApiBearerAuth()
@Controller()
export class TechniciansController {
  constructor(private readonly technicians: TechnicianService) {}

  @Get('technicians')
  list(@Query() query: TechniciansQueryDto): Promise<TechnicianPublic[]> {
    return this.technicians.listPublicTechnicians(query as TechniciansQuery);
  }
}
