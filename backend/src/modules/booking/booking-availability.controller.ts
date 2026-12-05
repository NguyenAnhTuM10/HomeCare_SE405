import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { technicianAvailabilityQuerySchema } from '@homecare/shared';
import type { TechnicianAvailability, TechnicianAvailabilityQuery } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { Roles } from '../identity';
import { BookingAvailabilityService } from './booking-availability.service';

class TechnicianAvailabilityQueryDto extends createZodDto(technicianAvailabilityQuerySchema) {}

@ApiTags('booking')
@ApiBearerAuth()
@Roles('CUSTOMER')
@Controller()
export class BookingAvailabilityController {
  constructor(private readonly availability: BookingAvailabilityService) {}

  @Get('technician-availability')
  getAvailability(@Query() query: TechnicianAvailabilityQueryDto): Promise<TechnicianAvailability> {
    return this.availability.getAvailability(query as TechnicianAvailabilityQuery);
  }
}
