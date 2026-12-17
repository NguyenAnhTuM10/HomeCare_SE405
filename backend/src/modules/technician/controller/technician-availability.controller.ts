import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { TechnicianAvailability, TechnicianAvailabilityQuery } from '@homecare/shared';
import { technicianAvailabilityQuerySchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { Roles } from '../../identity';
import { TechnicianAvailabilityService } from '../service/technician-availability.service';

class TechnicianAvailabilityQueryDto extends createZodDto(technicianAvailabilityQuerySchema) {}

@ApiTags('technician')
@ApiBearerAuth()
@Roles('CUSTOMER')
@Controller()
export class TechnicianAvailabilityController {
  constructor(private readonly availability: TechnicianAvailabilityService) {}

  @Get('technician-availability')
  getAvailability(@Query() query: TechnicianAvailabilityQueryDto): Promise<TechnicianAvailability> {
    return this.availability.getAvailability(query as TechnicianAvailabilityQuery);
  }
}
