import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { listServicesQuerySchema } from '@homecare/shared';
import type { BookingOptionsResponse, RepairOptionsResponse, ServiceView } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { CatalogService } from './catalog.service';

class ListServicesQueryDto extends createZodDto(listServicesQuerySchema) {}

/** Any signed-in role may read the catalog; there is no `@Public()` and no `@Roles()` here. */
@ApiTags('catalog')
@ApiBearerAuth()
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('services')
  listServices(@Query() query: ListServicesQueryDto): Promise<ServiceView[]> {
    return this.catalog.listServices(query.domain);
  }

  @Get('services/:id')
  getService(@Param('id', new ParseUUIDPipe()) id: string): Promise<ServiceView> {
    return this.catalog.getService(id);
  }

  @Get('booking-options')
  getBookingOptions(): Promise<BookingOptionsResponse> {
    return this.catalog.getBookingOptions();
  }

  @Get('repair-options')
  getRepairOptions(): Promise<RepairOptionsResponse> {
    return this.catalog.getRepairOptions();
  }
}
