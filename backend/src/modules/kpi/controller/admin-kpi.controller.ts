import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type {
  AdminKpiBookingsQuery,
  AdminKpiBookingsResponse,
  AdminKpiQuery,
  AdminKpiResponse,
} from '@homecare/shared';
import { Roles } from '../../identity';
import { AdminKpiBookingsQueryDto, AdminKpiQueryDto } from '../dto/admin-kpi.dto';
import { KpiService } from '../service/kpi.service';

/** HC-129: API KPI vận hành cho admin theo khoảng ngày. */
@Roles('ADMIN')
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin/kpi')
export class AdminKpiController {
  constructor(private readonly kpi: KpiService) {}

  @Get()
  get(@Query() query: AdminKpiQueryDto): Promise<AdminKpiResponse> {
    return this.kpi.getKpi(query as AdminKpiQuery);
  }

  @Get('bookings')
  bookings(@Query() query: AdminKpiBookingsQueryDto): Promise<AdminKpiBookingsResponse> {
    return this.kpi.getBookings(query as AdminKpiBookingsQuery);
  }
}
